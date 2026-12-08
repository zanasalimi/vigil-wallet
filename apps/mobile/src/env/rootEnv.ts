import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

/**
 * Expo reads `.env` from the app folder only, but this repo keeps one file at its root. The
 * app's own file wins; variables already set in the shell are never overwritten.
 */
export function loadRootEnv(appDir: string): void {
  if (existsSync(join(appDir, '.env'))) return;
  const rootFile = join(appDir, '..', '..', '.env');
  if (!existsSync(rootFile)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(rootFile, 'utf8')))) {
    process.env[key] ??= value;
  }
}
