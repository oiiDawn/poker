import OpenAI from 'openai';
import { Card, AIDecision, GameStage, Player, LLMConfig } from '../types';
import { aiDecide } from './rule-based';
import { cardsStr } from '../ui/renderer';

const API_TIMEOUT = 10000;
const API_MAX_RETRIES = 2;
export const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';
const MAX_COMPLETION_TOKENS = 1024;

let _cachedClient: { key: string; client: OpenAI } | null = null;

const LLM_SYSTEM_PROMPT = `You are a professional Texas Hold'em poker player. You make rational decisions based on pot odds, hand strength, and opponent stacks, occasionally bluffing.

CRITICAL: Respond with ONLY a valid JSON object matching this exact schema:
{
  "reasoning": "<one short sentence>",
  "action": "fold" | "check" | "call" | "raise" | "allin",
  "amount": <positive integer, only when action is "raise">
}

Examples of valid JSON responses:
{"reasoning":"I have a strong flush draw and good pot odds.","action":"call"}
{"reasoning":"My pocket aces are strong pre-flop.","action":"raise","amount":100}
{"reasoning":"The board is dangerous and I only have ace high.","action":"fold"}
{"reasoning":"No one has bet yet and I want to see the next card.","action":"check"}
{"reasoning":"I am committing my remaining stack with top two pair.","action":"allin"}

Rules:
- When callAmount is 0, you can check, raise, or allin (never call)
- When callAmount > 0, you must fold, call, raise, or allin (never check)
- When action is "raise", "amount" MUST be a positive integer (minimum 20); never use 0
- Output ONLY raw JSON, no markdown code fences or extra text`;

const STAGE_LABELS: Record<GameStage, string> = {
  preflop: 'Pre-flop',
  flop: 'Flop',
  turn: 'Turn',
  river: 'River',
};

function getGameStage(community: Card[]): GameStage {
  if (community.length === 0) return 'preflop';
  if (community.length === 3) return 'flop';
  if (community.length === 4) return 'turn';
  return 'river';
}

function buildLlmPrompt(
  player: Player,
  community: Card[],
  pot: number,
  callAmount: number,
  players: Player[]
): string {
  const stage = STAGE_LABELS[getGameStage(community)];

  const opponents = players
    .filter(p => p.id !== player.id && !p.folded)
    .map(p => `  ${p.name}: ${p.chips} chips${p.allIn ? ' (all-in)' : ''}`)
    .join('\n');

  return `Stage: ${stage}
Your hand: ${cardsStr(player.hand)}
Community cards: ${community.length > 0 ? cardsStr(community) : '(none)'}
Pot: ${pot}
To call: ${callAmount} (0 means you can check)
Your chips: ${player.chips}
Other players:
${opponents}

Make your decision in JSON.`;
}

function extractJsonText(rawText: string): string {
  let cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  return cleaned;
}

function parseRaiseAmount(rawAmount: unknown): number | null {
  if (typeof rawAmount === 'number') {
    return Number.isFinite(rawAmount) ? Math.floor(rawAmount) : null;
  }
  if (typeof rawAmount === 'string') {
    const trimmed = rawAmount.trim();
    if (trimmed === '') return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? Math.floor(parsed) : null;
  }
  return null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseLlmResponse(text: string, player: Player, callAmount: number): AIDecision {
  if (!text || text.trim().length === 0) {
    throw new Error('LLM returned empty response');
  }

  const cleaned = extractJsonText(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot parse JSON: ${msg}`);
  }

  if (!isPlainRecord(parsed) || typeof parsed.action !== 'string') {
    throw new Error('Cannot parse JSON: missing action field');
  }

  const verb = parsed.action.trim().toLowerCase();

  if (verb === 'fold') return { action: 'fold' };
  if (verb === 'check') return callAmount > 0 ? { action: 'call' } : { action: 'check' };
  if (verb === 'call') return callAmount === 0 ? { action: 'check' } : { action: 'call' };
  if (verb === 'allin' || verb === 'all-in' || verb === 'all_in') {
    return { action: 'allin' };
  }
  if (verb === 'raise') {
    if (callAmount >= player.chips) {
      return { action: 'call' };
    }

    const amount = parseRaiseAmount(parsed.amount);
    const minRaise = Math.max(callAmount, 20);

    if (amount !== null && amount <= 0) {
      return callAmount > 0 ? { action: 'call' } : { action: 'check' };
    }

    if (amount !== null && amount < minRaise && callAmount > 0 && amount <= callAmount) {
      return { action: 'call' };
    }

    const effectiveAmount = amount !== null ? Math.max(amount, minRaise) : minRaise;
    const maxRaiseAboveCall = player.chips - callAmount;
    if (effectiveAmount >= maxRaiseAboveCall) {
      return { action: 'allin' };
    }

    return { action: 'raise', amount: effectiveAmount };
  }

  throw new Error(`Unknown action: ${verb}`);
}

function getOpenAIClient(config: LLMConfig): OpenAI {
  const cacheKey = `${config.apiKey}\0${config.baseUrl ?? ''}`;
  if (!_cachedClient || _cachedClient.key !== cacheKey) {
    _cachedClient = {
      key: cacheKey,
      client: new OpenAI({
        apiKey: config.apiKey,
        baseURL: config.baseUrl,
        timeout: API_TIMEOUT,
        maxRetries: API_MAX_RETRIES,
      }),
    };
  }
  return _cachedClient.client;
}

async function callOpenAIAPI(config: LLMConfig, prompt: string): Promise<string> {
  const client = getOpenAIClient(config);
  const response = await client.chat.completions.create({
    model: config.modelName || DEFAULT_OPENAI_MODEL,
    max_completion_tokens: MAX_COMPLETION_TOKENS,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: LLM_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
  });
  return response.choices[0]?.message?.content?.trim() || '';
}

export interface LLMConnectionTestResult {
  ok: boolean;
  error?: string;
}

function formatConnectionError(err: unknown): string {
  if (err instanceof OpenAI.APIError) {
    if (err.status === 401) return 'Authentication failed (401): Invalid API key';
    if (err.status === 403) return 'Access denied (403): Check API key permissions';
    if (err.status === 404) return 'Not found (404): Check Base URL or model name';
    if (err.status === 429) return 'Rate limit or quota exceeded (429)';
    return `API error (${err.status ?? 'unknown'}): ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Perform a lightweight connectivity test against the configured LLM endpoint. */
export async function testLLMConnection(config: LLMConfig): Promise<LLMConnectionTestResult> {
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: API_TIMEOUT,
    maxRetries: 0,
  });

  try {
    const response = await client.chat.completions.create({
      model: config.modelName || DEFAULT_OPENAI_MODEL,
      max_completion_tokens: 128,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Respond with ONLY valid JSON: {"ok": true}' },
        { role: 'user', content: 'ping' },
      ],
    });
    if (!response.choices || response.choices.length === 0) {
      return { ok: false, error: 'Model returned no choices' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatConnectionError(err) };
  }
}

function resolveEffectiveConfig(config?: LLMConfig): LLMConfig {
  if (config) return config;
  return {
    apiKey: process.env.OPENAI_API_KEY?.trim() || '',
    baseUrl: process.env.OPENAI_BASE_URL?.trim() || undefined,
    modelName: process.env.OPENAI_MODEL?.trim() || undefined,
  };
}

export async function llmDecideWithFallback(
  player: Player,
  community: Card[],
  pot: number,
  callAmount: number,
  players: Player[],
  addEvent: (msg: string) => void,
  roundNumber: number = 1,
  config?: LLMConfig
): Promise<AIDecision> {
  const thinkingText = ` ⏳ ${player.name} thinking...`;
  const clearThinking = (): void => {
    process.stdout.write('\r' + ' '.repeat(thinkingText.length + 2) + '\r');
  };

  try {
    process.stdout.write(thinkingText);

    const prompt = buildLlmPrompt(player, community, pot, callAmount, players);
    const effectiveConfig = resolveEffectiveConfig(config);
    const responseText = await callOpenAIAPI(effectiveConfig, prompt);

    const decision = parseLlmResponse(responseText, player, callAmount);
    clearThinking();
    return decision;
  } catch (err) {
    clearThinking();
    if (err instanceof OpenAI.APIError) {
      if (err.status === 401) addEvent(' ⚠️  Authentication failed');
      else if (err.status === 429) addEvent(' ⚠️  Rate limit exceeded');
      else addEvent(` ⚠️  API error: ${err.message}`);
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.startsWith('Cannot parse') ||
        msg.startsWith('Unknown action:') ||
        msg === 'LLM returned empty response'
      ) {
        addEvent(` ⚠️  LLM response error: ${msg}`);
      } else {
        addEvent(` ⚠️  Network error: ${msg}`);
      }
    }
    return aiDecide(
      player.hand,
      community,
      pot,
      callAmount,
      player.chips,
      'conservative',
      getGameStage(community),
      roundNumber
    );
  }
}
