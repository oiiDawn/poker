import * as fs from 'fs';
import { LLMConfig } from '../types';
import { getEnvFilePath, isSingleExecutable } from '../env';
import { DEFAULT_OPENAI_MODEL, testLLMConnection } from '../ai/llm';
import { arrowMenu, clearScreen, colors, readInput } from '../ui/tui';
import { padToWidth } from '../ui/renderer';

export interface ProviderPreset {
  readonly id: 'openai' | 'deepseek' | 'openrouter' | 'ollama' | 'custom';
  readonly label: string;
  readonly name: string;
  readonly defaultBaseUrl: string | undefined;
  readonly defaultModel: string;
  readonly editBaseUrl: boolean;
  readonly apiKeyOptional: boolean;
  readonly defaultApiKey?: string;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI  (gpt-6-luna)',
    name: 'OpenAI',
    defaultBaseUrl: undefined,
    defaultModel: 'gpt-6-luna',
    editBaseUrl: false,
    apiKeyOptional: false,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek  (deepseek-flash)',
    name: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    editBaseUrl: false,
    apiKeyOptional: false,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter  (openai/gpt-6-luna)',
    name: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-6-luna',
    editBaseUrl: false,
    apiKeyOptional: false,
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)  (gemma4)',
    name: 'Ollama (Local)',
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'gemma4',
    editBaseUrl: true,
    apiKeyOptional: true,
    defaultApiKey: 'ollama',
  },
  {
    id: 'custom',
    label: 'Custom  (OpenAI-compatible)',
    name: 'Custom (OpenAI-compatible)',
    defaultBaseUrl: undefined,
    defaultModel: 'gpt-6-luna',
    editBaseUrl: true,
    apiKeyOptional: false,
  },
];

export type LLMSetupOutcome =
  | { status: 'configured'; config: LLMConfig }
  | { status: 'fallback_rule' }
  | { status: 'back' };

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 8) {
    return '*'.repeat(Math.max(4, trimmed.length));
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function loadExistingLLMConfig(): LLMConfig | undefined {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return undefined;
  const baseUrl = process.env.OPENAI_BASE_URL?.trim() || undefined;
  const modelName = process.env.OPENAI_MODEL?.trim() || undefined;
  return { apiKey, baseUrl, modelName };
}

function formatEnvValue(value: string): string {
  const singleLine = value.replace(/[\r\n]/g, '');
  const escaped = singleLine.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

function applyEnvEntry(
  lines: string[],
  key: string,
  value: string | undefined,
): string[] {
  const activeRegex = new RegExp(`^\\s*${key}\\s*=`);
  const commentedRegex = new RegExp(`^\\s*#\\s*${key}\\s*=`);
  const nextLines: string[] = [];
  let handled = false;

  for (const line of lines) {
    if (activeRegex.test(line)) {
      if (!handled) {
        nextLines.push(
          value !== undefined ? `${key}=${formatEnvValue(value)}` : `# ${key}=`,
        );
        handled = true;
      }
      continue;
    }
    if (!handled && commentedRegex.test(line) && value !== undefined) {
      nextLines.push(`${key}=${formatEnvValue(value)}`);
      handled = true;
      continue;
    }
    nextLines.push(line);
  }

  if (!handled && value !== undefined) {
    nextLines.push(`${key}=${formatEnvValue(value)}`);
  }
  return nextLines;
}

function syncProcessEnv(config: LLMConfig): void {
  process.env.OPENAI_API_KEY = config.apiKey;
  if (config.baseUrl) process.env.OPENAI_BASE_URL = config.baseUrl;
  else delete process.env.OPENAI_BASE_URL;

  if (config.modelName) process.env.OPENAI_MODEL = config.modelName;
  else delete process.env.OPENAI_MODEL;
}

export function saveLLMConfigToEnv(
  config: LLMConfig,
  envPath: string = getEnvFilePath(),
): { ok: boolean; error?: string } {
  syncProcessEnv(config);

  try {
    let eol = '\n';
    let lines: string[] = [];
    if (fs.existsSync(envPath)) {
      const raw = fs.readFileSync(envPath, 'utf8');
      if (raw.includes('\r\n')) eol = '\r\n';
      lines = raw.split(/\r?\n/);
      if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
      }
    } else {
      lines = ['# OpenAI / OpenAI-Compatible LLM Configuration'];
    }

    lines = applyEnvEntry(lines, 'OPENAI_API_KEY', config.apiKey);
    lines = applyEnvEntry(lines, 'OPENAI_BASE_URL', config.baseUrl);
    lines = applyEnvEntry(lines, 'OPENAI_MODEL', config.modelName);

    fs.writeFileSync(envPath, lines.join(eol) + eol, 'utf8');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function renderSummaryBox(config: LLMConfig): void {
  const baseUrlDisplay = config.baseUrl || 'https://api.openai.com/v1 (default)';
  const modelDisplay = config.modelName || `${DEFAULT_OPENAI_MODEL} (default)`;
  const maxContentLen = Math.max(
    25,
    `  API Key  : ${maskApiKey(config.apiKey)}`.length,
    `  Base URL : ${baseUrlDisplay}`.length,
    `  Model    : ${modelDisplay}`.length,
  );
  const innerWidth = Math.max(56, maxContentLen + 2);
  const top = `${colors.cyan}┌${'─'.repeat(innerWidth)}┐${colors.reset}`;
  const bot = `${colors.cyan}└${'─'.repeat(innerWidth)}┘${colors.reset}`;
  const row = (text: string): string =>
    `${colors.cyan}│${colors.reset}${padToWidth(text, innerWidth)}${colors.cyan}│${colors.reset}`;

  process.stdout.write(`${top}\n`);
  process.stdout.write(`${row(`  ${colors.bright}Current LLM Configuration${colors.reset}`)}\n`);
  process.stdout.write(`${row(`  API Key  : ${colors.yellow}${maskApiKey(config.apiKey)}${colors.reset}`)}\n`);
  process.stdout.write(`${row(`  Base URL : ${colors.cyan}${baseUrlDisplay}${colors.reset}`)}\n`);
  process.stdout.write(`${row(`  Model    : ${colors.green}${modelDisplay}${colors.reset}`)}\n`);
  process.stdout.write(`${bot}\n\n`);
}

async function promptBaseUrl(
  preset: ProviderPreset,
  draft?: LLMConfig,
): Promise<string | undefined | null> {
  if (!preset.editBaseUrl) {
    const label = preset.defaultBaseUrl ?? 'https://api.openai.com/v1 (default)';
    process.stdout.write(` Base URL: ${colors.cyan}${label}${colors.reset}\n`);
    return preset.defaultBaseUrl;
  }

  const defaultUrl =
    preset.id === 'ollama'
      ? (preset.defaultBaseUrl ?? 'http://localhost:11434/v1')
      : (draft?.baseUrl || 'https://api.openai.com/v1');

  while (true) {
    const raw = await readInput(` Base URL [default: ${defaultUrl}]: `, {
      allowCancel: true,
    });
    if (raw === null) return null;
    const trimmed = raw.trim() || defaultUrl;
    if (isValidHttpUrl(trimmed)) return trimmed;
    process.stdout.write(` ${colors.red}Invalid URL. Must start with http:// or https://${colors.reset}\n`);
  }
}

async function promptApiKey(
  preset: ProviderPreset,
  draft?: LLMConfig,
): Promise<string | null> {
  if (preset.apiKeyOptional) {
    const defaultKey = preset.defaultApiKey ?? 'ollama';
    const raw = await readInput(` API Key [optional, default: ${defaultKey}]: `, {
      allowCancel: true,
    });
    if (raw === null) return null;
    return raw.trim() || defaultKey;
  }

  while (true) {
    const prompt = draft?.apiKey
      ? ` API Key [Enter to keep ${maskApiKey(draft.apiKey)}]: `
      : ' API Key: ';
    const raw = await readInput(prompt, { allowCancel: true });
    if (raw === null) return null;
    const trimmed = raw.trim();
    if (trimmed) return trimmed;
    if (draft?.apiKey) return draft.apiKey;
    process.stdout.write(` ${colors.red}API Key is required.${colors.reset}\n`);
  }
}

async function promptModelName(
  preset: ProviderPreset,
  draft?: LLMConfig,
): Promise<string | null> {
  const defaultModel =
    preset.id === 'custom'
      ? (draft?.modelName || preset.defaultModel)
      : preset.defaultModel;
  const raw = await readInput(` Model name [default: ${defaultModel}]: `, {
    allowCancel: true,
  });
  if (raw === null) return null;
  return raw.trim() || defaultModel;
}

function persistAndReport(config: LLMConfig): void {
  const envPath = getEnvFilePath();
  const saved = saveLLMConfigToEnv(config, envPath);
  if (saved.ok) {
    const location = isSingleExecutable() ? envPath : '.env';
    process.stdout.write(` ${colors.dim}Saved configuration to ${location}${colors.reset}\n`);
  } else {
    process.stdout.write(
      ` ${colors.yellow}⚠️  Could not save .env (${saved.error}); using configuration for this session only.${colors.reset}\n`,
    );
  }
}

async function runLLMWizard(
  renderHeader: () => void,
  initialDraft?: LLMConfig,
): Promise<LLMSetupOutcome> {
  let draft = initialDraft;
  const providerOptions = [...PROVIDER_PRESETS.map((p) => p.label), '← Back'];

  while (true) {
    clearScreen();
    renderHeader();
    process.stdout.write(` ${colors.bright}LLM Configuration Wizard${colors.reset}\n`);
    process.stdout.write(` ${colors.dim}Tip: Press Esc during text input to go back.${colors.reset}\n\n`);

    const providerIdx = await arrowMenu(providerOptions, 'Select LLM provider:');
    if (providerIdx === providerOptions.length - 1) {
      return { status: 'back' };
    }

    const preset = PROVIDER_PRESETS[providerIdx];
    process.stdout.write(` Provider: ${colors.cyan}${preset.name}${colors.reset}\n`);

    const baseUrl = await promptBaseUrl(preset, draft);
    if (baseUrl === null) continue;

    const apiKey = await promptApiKey(preset, draft);
    if (apiKey === null) continue;

    const modelName = await promptModelName(preset, draft);
    if (modelName === null) continue;

    const candidate: LLMConfig = { apiKey, baseUrl, modelName };
    draft = candidate;

    process.stdout.write(
      `\n ⏳ Testing connection to ${colors.cyan}${candidate.modelName}${colors.reset}...\n`,
    );
    const result = await testLLMConnection(candidate);

    if (result.ok) {
      process.stdout.write(` ${colors.green}✓ Connection successful!${colors.reset}\n`);
      persistAndReport(candidate);
      process.stdout.write('\n');
      return { status: 'configured', config: candidate };
    }

    process.stdout.write(` ${colors.red}✗ Connection failed: ${result.error}${colors.reset}\n\n`);
    const retryIdx = await arrowMenu(
      ['Reconfigure', 'Save and continue anyway', 'Switch to Rule-based AI'],
      'Connection test failed:',
    );

    if (retryIdx === 0) continue;
    if (retryIdx === 1) {
      persistAndReport(candidate);
      process.stdout.write('\n');
      return { status: 'configured', config: candidate };
    }
    return { status: 'fallback_rule' };
  }
}

export async function configureLLMInteractive(
  renderHeader: () => void,
): Promise<LLMSetupOutcome> {
  const existing = loadExistingLLMConfig();
  if (!existing) {
    return runLLMWizard(renderHeader);
  }

  while (true) {
    clearScreen();
    renderHeader();
    renderSummaryBox(existing);

    const choice = await arrowMenu(
      ['Use current configuration', 'Reconfigure LLM', 'Back to mode selection'],
      'Existing LLM configuration:',
    );

    if (choice === 0) {
      return { status: 'configured', config: existing };
    }
    if (choice === 2) {
      return { status: 'back' };
    }

    const wizardOutcome = await runLLMWizard(renderHeader, existing);
    if (wizardOutcome.status !== 'back') {
      return wizardOutcome;
    }
  }
}
