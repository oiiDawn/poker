import * as path from 'path';
import dotenv from 'dotenv';

/** Return true when running inside a Node.js Single Executable Application. */
export function isSingleExecutable(): boolean {
  try {
    const mod: unknown = require('node:sea');
    if (
      typeof mod === 'object' &&
      mod !== null &&
      'isSea' in mod &&
      typeof (mod as { isSea: unknown }).isSea === 'function'
    ) {
      return Boolean((mod as { isSea: () => boolean }).isSea());
    }
    return false;
  } catch {
    return false;
  }
}

/** Resolve the .env file path next to the executable in SEA mode, or cwd otherwise. */
export function getEnvFilePath(): string {
  if (isSingleExecutable()) {
    return path.resolve(path.dirname(process.execPath), '.env');
  }
  return path.resolve(process.cwd(), '.env');
}

/** Load environment variables from the resolved .env file without startup banner noise. */
export function loadEnv(): void {
  dotenv.config({ path: getEnvFilePath(), quiet: true });
}
