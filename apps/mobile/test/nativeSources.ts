// Shared by the tests that check the generated native files: where they are, how to rerun the
// generators in check mode, and which names the hand-written native code refers to.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const signerRoot = join(__dirname, '..', 'modules', 'signer');
const mobileRoot = join(__dirname, '..');

export const kotlinUi = join(
  signerRoot,
  'android',
  'src',
  'main',
  'java',
  'app',
  'vigil',
  'signer',
  'ui',
);
export const swiftUi = join(signerRoot, 'ios', 'UI');

export const read = (path: string): string => readFileSync(path, 'utf8');

export function runGenerator(script: string): { status: number | null; stderr: string } {
  const result = spawnSync(process.execPath, [join(mobileRoot, 'scripts', script), '--check'], {
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr };
}

function sourceFiles(dir: string, extension: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'build' ? [] : sourceFiles(path, extension);
    return entry.name.endsWith(extension) ? [path] : [];
  });
}

export const kotlinSources = (): string[] => sourceFiles(join(signerRoot, 'android', 'src'), '.kt');
export const swiftSources = (): string[] => sourceFiles(join(signerRoot, 'ios'), '.swift');

/** Every `Object.member` the given files use, for the object names given. */
export function references(files: string[], objects: string[]): Map<string, Set<string>> {
  const found = new Map(objects.map((name) => [name, new Set<string>()]));
  const pattern = new RegExp(`\\b(${objects.join('|')})\\.([A-Za-z_][A-Za-z0-9_]*)`, 'g');
  for (const file of files) {
    for (const match of read(file).matchAll(pattern)) {
      found.get(match[1] ?? '')?.add(match[2] ?? '');
    }
  }
  return found;
}

/** The members each object declares in a generated Kotlin or Swift file. */
export function declarations(source: string, kind: 'kotlin' | 'swift'): Map<string, Set<string>> {
  const objectPattern =
    kind === 'kotlin'
      ? /internal object (\w+) \{\n([\s\S]*?)\n\}/g
      : /enum (\w+) \{\n([\s\S]*?)\n\}/g;
  const memberPattern =
    kind === 'kotlin' ? /^ {2}(?:const )?(?:val|fun) (\w+)/gm : /^ {2}static (?:let|func) (\w+)/gm;
  const found = new Map<string, Set<string>>();
  for (const object of source.matchAll(objectPattern)) {
    const names = [...(object[2] ?? '').matchAll(memberPattern)].map((member) => member[1] ?? '');
    found.set(object[1] ?? '', new Set(names));
  }
  return found;
}

/** Names added to Copy by extension, in the hand-written file next to the generated one. */
export function copyExtensions(source: string, kind: 'kotlin' | 'swift'): Set<string> {
  const pattern = kind === 'kotlin' ? /^internal fun Copy\.(\w+)/gm : /^ {2}static func (\w+)/gm;
  return new Set([...source.matchAll(pattern)].map((match) => match[1] ?? ''));
}
