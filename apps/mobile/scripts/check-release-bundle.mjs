// Fails when a release bundle still holds text that only the kit scenario, a development aid, uses.
// Usage: node apps/mobile/scripts/check-release-bundle.mjs <dir of an `expo export`>

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const marker = 'The kit scenario is on';

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

export function findDevOnlyText(dir) {
  return filesUnder(dir).filter((path) => readFileSync(path).includes(marker));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (dir === undefined) {
    process.stderr.write('Usage: check-release-bundle.mjs <bundle dir>\n');
    process.exit(2);
  }
  const found = findDevOnlyText(dir);
  if (found.length > 0) {
    process.stderr.write(`Development-only text is in the release bundle:\n${found.join('\n')}\n`);
    process.exit(1);
  }
}
