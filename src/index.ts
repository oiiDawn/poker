import { loadEnv } from './env';
import { PokerGame } from './game';

loadEnv();

async function main(): Promise<void> {
  const game = new PokerGame({
    aiMode: 'rule',
    numOpponents: 1,
    initialChips: 1000
  });

  await game.run();
  process.exit(0);
}

main().catch(err => {
  console.error('Game error:', err);
  process.exit(1);
});
