import {
  Player,
  AIPersonality,
  GameConfig,
  LLMConfig,
} from "../types";
import { arrowMenu, colors, clearScreen } from "../ui/tui";
import { padToWidth } from "../ui/renderer";
import { configureLLMInteractive } from "./llm-setup";

const AI_NAMES = [
  "Alice",
  "Bob",
  "Carol",
  "Dave",
  "Frank",
  "Grace",
  "Henry",
  "Iris",
];
const AI_PERSONALITIES: AIPersonality[] = [
  "aggressive",
  "conservative",
  "bluffer",
  "calling_station",
];

export function renderWelcomeBanner(): void {
  const welcomeWidth = 39;
  const welcomeContentWidth = welcomeWidth - 2;
  const welcomeTopBar = `${colors.cyan}${colors.bright}╔${"═".repeat(welcomeContentWidth)}╗${colors.reset}`;
  const welcomeBotBar = `${colors.cyan}${colors.bright}╚${"═".repeat(welcomeContentWidth)}╝${colors.reset}`;
  const emptyLine = `${colors.cyan}${colors.bright}║${" ".repeat(welcomeContentWidth)}║${colors.reset}`;
  const welcomeText = `  ${colors.yellow}🃏  Welcome to Texas Hold'em!${colors.cyan}`;
  const welcomeLine = `${colors.cyan}${colors.bright}║${colors.reset}${padToWidth(welcomeText, welcomeContentWidth)}${colors.cyan}${colors.bright}║${colors.reset}`;

  process.stdout.write("\n");
  process.stdout.write(welcomeTopBar + "\n");
  process.stdout.write(emptyLine + "\n");
  process.stdout.write(welcomeLine + "\n");
  process.stdout.write(emptyLine + "\n");
  process.stdout.write(welcomeBotBar + "\n\n");
}

export async function setupGame(config: GameConfig): Promise<Player[]> {
  let useLLM = false;
  let llmConfig: LLMConfig | undefined;

  while (true) {
    clearScreen();
    renderWelcomeBanner();

    const modeIdx = await arrowMenu(["Rule-based AI", "LLM AI"], "Select mode:");
    if (modeIdx === 0) {
      useLLM = false;
      llmConfig = undefined;
      break;
    }

    const outcome = await configureLLMInteractive(renderWelcomeBanner);
    if (outcome.status === "back") continue;

    if (outcome.status === "fallback_rule") {
      useLLM = false;
      llmConfig = undefined;
      process.stdout.write(" Using rule-based AI.\n\n");
      break;
    }

    useLLM = true;
    llmConfig = outcome.config;
    break;
  }

  config.aiMode = useLLM ? "llm" : "rule";
  config.llmConfig = llmConfig;

  const numAIIdx = await arrowMenu(
    ["1 opponent", "2 opponents", "3 opponents", "4 opponents"],
    "Number of AI opponents:",
  );
  const numAI = numAIIdx + 1;

  let roster: { name: string; personality: AIPersonality | "llm" }[];
  if (useLLM && llmConfig) {
    const llmNames = ["Eve", "Eve-2", "Eve-3", "Eve-4"];
    roster = llmNames
      .slice(0, numAI)
      .map((name) => ({ name, personality: "llm" as const }));
  } else {
    const shuffledNames = [...AI_NAMES]
      .sort(() => Math.random() - 0.5)
      .slice(0, numAI);
    const shuffledPersonalities = [...AI_PERSONALITIES].sort(
      () => Math.random() - 0.5,
    );
    roster = shuffledNames.map((name, i) => ({
      name,
      personality: shuffledPersonalities[i % shuffledPersonalities.length],
    }));
  }

  const players: Player[] = [
    {
      id: "player",
      name: "You",
      chips: config.initialChips,
      personality: null,
      hand: [],
      folded: false,
      allIn: false,
      bet: 0,
      totalContributed: 0,
      rebuys: 0,
    },
    ...roster.map((r, i) => ({
      id: `ai_${i}`,
      name: r.name,
      chips: config.initialChips,
      personality: r.personality,
      hand: [],
      folded: false,
      allIn: false,
      bet: 0,
      totalContributed: 0,
      rebuys: 0,
    })),
  ];

  const aiDesc = players
    .slice(1)
    .map((p) => `${colors.cyan}${p.name}${colors.reset}`)
    .join(", ");
  process.stdout.write(
    `\n${colors.bright}Opponents:${colors.reset} ${aiDesc}\n`,
  );
  process.stdout.write(
    `${colors.yellow}Rules: Small blind 10, Big blind 20, Dealer rotates each round${colors.reset}\n\n`,
  );

  return players;
}
