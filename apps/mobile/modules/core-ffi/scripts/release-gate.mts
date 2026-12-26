// Fails when a release build could trust the committed development server key.
//
//   node scripts/release-gate.mts [artefact...]
//
// Checks the release build configuration and scans each given file or directory (native
// libraries, generated bindings) for the development key's id and public key bytes, and for
// the marker that development builds compile in.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// The public key from crates/core/src/signed_response.rs.
export const DEV_PUBLIC_KEY = Buffer.from(
  '60dcb2cd5114c2bb6c5ef1eec70abba0b8d747409b27726bc72942e6794e2281',
  'hex',
);
export const DEV_KID = createHash('sha256').update(DEV_PUBLIC_KEY).digest('hex').slice(0, 16);

// Compiled into the core by the `dev-key` feature. It stays one string however the key bytes
// are optimised.
export const DEV_BUILD_MARKER = 'VIGIL-DEVELOPMENT-KEY-BUILD';

const FORBIDDEN_FEATURES = /dev-fixtures|dev-key/;

export function configProblems(name: string, text: string): string[] {
  return FORBIDDEN_FEATURES.test(text) ? [`${name} enables a development feature`] : [];
}

export function artefactProblems(name: string, bytes: Buffer): string[] {
  const problems: string[] = [];
  if (bytes.includes(DEV_PUBLIC_KEY)) problems.push(`${name} contains the development public key`);
  if (bytes.includes(Buffer.from(DEV_KID, 'utf8'))) {
    problems.push(`${name} contains the development key id`);
  }
  if (bytes.includes(Buffer.from(DEV_PUBLIC_KEY.toString('hex'), 'utf8'))) {
    problems.push(`${name} contains the development public key in hex`);
  }
  if (bytes.includes(Buffer.from(DEV_BUILD_MARKER, 'utf8'))) {
    problems.push(`${name} contains the development build marker`);
  }
  return problems;
}

function* files(path: string): Generator<string> {
  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path)) yield* files(join(path, entry));
  } else {
    yield path;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const problems: string[] = configProblems(
    'ubrn.config.yaml',
    readFileSync(join(packageDir, 'ubrn.config.yaml'), 'utf8'),
  );
  for (const target of process.argv.slice(2)) {
    if (!existsSync(target)) {
      problems.push(`${target} does not exist`);
      continue;
    }
    for (const file of files(target)) problems.push(...artefactProblems(file, readFileSync(file)));
  }
  if (problems.length > 0) {
    process.stderr.write(`${problems.join('\n')}\n`);
    process.exit(1);
  }
}
