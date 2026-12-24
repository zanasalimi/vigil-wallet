// Checks the flows without a device: every YAML file parses, every flow or script it runs
// exists, and every element id it taps or asserts is defined by the app. Run it from anywhere:
//
//   node apps/mobile/e2e/scripts/check-flows.mjs
//
// Ids come from the React Native sources (a `testID` prop, plain or built from a template) and,
// for the families the native signer owns, from its sources. A template becomes a pattern,
// so `approval-${row.key}` accepts any `approval-...`. The check is only as strict as the ids
// are static; what it cannot know it says so instead of passing quietly.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const e2eDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = resolve(e2eDir, '..');

// Ids the native signer screens carry, which no JavaScript source defines.
const nativePrefixes = [
  'sign-',
  'pin-key-',
  'word-',
  'phrase-entry',
  'seed-word-',
  'seed-reveal-',
  'check-prompt',
  'check-chip-',
  'pair-code',
  'pair-matches',
  'pair-differs',
  'intent-chip-',
];
// Ids of Android's own views, which the app neither owns nor can rename.
const systemPrefix = 'android:id/';

function walk(dir, keep) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'build' || name === '.git') return [];
    return statSync(path).isDirectory() ? walk(path, keep) : keep(path) ? [path] : [];
  });
}

const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, '$2');
const hasTemplate = (value) => value.includes('${');
const templateToPattern = (value) =>
  new RegExp(
    '^' +
      value
        .split(/\$\{[^}]*\}/)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.+') +
      '$',
  );

function appIds() {
  const sources = ['app', 'src'].flatMap((folder) =>
    walk(join(appDir, folder), (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)),
  );
  const exact = new Set();
  const patterns = [];
  const suffixes = [];
  for (const path of sources) {
    const text = readFileSync(path, 'utf8');
    for (const prop of text.matchAll(/[tT]estID(?:\s*[=:]\s*|\s*=\s*\{)([^\n]*)/g)) {
      for (const literal of prop[1].matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)) {
        const value = literal[1] ?? literal[2] ?? literal[3] ?? '';
        if (value === '') continue;
        if (!hasTemplate(value)) {
          exact.add(value);
        } else if (value.startsWith('${')) {
          // A forwarded id plus a suffix: it names a child of whatever id the caller passes.
          const suffix = value.replace(/^\$\{[^}]*\}/, '');
          if (!hasTemplate(suffix)) suffixes.push(suffix);
        } else {
          patterns.push(templateToPattern(value));
        }
      }
    }
  }
  return { exact, patterns, suffixes };
}

function nativeSourcesMention(prefix) {
  const files = ['android', 'ios'].flatMap((folder) =>
    walk(join(appDir, 'modules', 'signer', folder), (path) => /\.(kt|swift)$/.test(path)),
  );
  return files.some((path) => readFileSync(path, 'utf8').includes(`"${prefix}`));
}

function yamlParser() {
  try {
    return createRequire(import.meta.url)('js-yaml');
  } catch {
    return null;
  }
}

const flows = walk(e2eDir, (path) => path.endsWith('.yaml'));
const known = appIds();
const parser = yamlParser();
const problems = [];
const warnings = [];
const usedNative = new Set();
let checkedIds = 0;

if (parser === null) warnings.push('js-yaml is not installed: files were scanned, not parsed');

for (const flow of flows) {
  const name = relative(e2eDir, flow);
  const text = readFileSync(flow, 'utf8');
  if (parser !== null) {
    try {
      parser.loadAll(text);
    } catch (error) {
      problems.push(`${name}: ${error.message.split('\n')[0]}`);
      continue;
    }
  }
  for (const reference of text.matchAll(
    /^[ \t]*(?:-[ \t]+)?(?:file|runFlow|runScript):[ \t]*(\S.*?)[ \t]*$/gm,
  )) {
    const target = unquote(reference[1]);
    if (!hasTemplate(target) && !existsSync(resolve(dirname(flow), target))) {
      problems.push(`${name}: runs ${target}, which does not exist`);
    }
  }
  const ids = [...text.matchAll(/^\s*(?:-\s+)?(?:id|PASTE_ID):\s*(.+?)\s*$/gm)].map((match) =>
    unquote(match[1]),
  );
  for (const id of ids) {
    if (id.startsWith(systemPrefix) || /^\$\{[^}]*\}$/.test(id)) continue;
    checkedIds += 1;
    const prefix = nativePrefixes.find((candidate) => id.startsWith(candidate));
    if (prefix !== undefined) {
      usedNative.add(prefix);
      continue;
    }
    const sample = id.replace(/\$\{[^}]*\}/g, '1');
    let pattern = null;
    try {
      pattern = new RegExp(`^${sample}$`);
    } catch {
      problems.push(`${name}: id ${id} is not a valid pattern`);
      continue;
    }
    // A subflow that takes the parent id as a parameter can only be checked against the
    // forwarded suffixes; the caller's own id is checked where the caller passes it.
    const forwarded =
      /^\$\{[^}]*\}/.test(id) && known.suffixes.includes(id.replace(/^\$\{[^}]*\}/, ''));
    const defined =
      forwarded ||
      known.exact.has(sample) ||
      [...known.exact].some((candidate) => pattern.test(candidate)) ||
      known.patterns.some((candidate) => candidate.test(sample)) ||
      known.suffixes.some(
        (suffix) => sample.endsWith(suffix) && known.exact.has(sample.slice(0, -suffix.length)),
      );
    if (!defined) problems.push(`${name}: no element has the id ${id}`);
  }
}

for (const prefix of usedNative) {
  if (!nativeSourcesMention(prefix)) {
    warnings.push(`no native source sets an id starting with "${prefix}", yet flows rely on it`);
  }
}

for (const warning of warnings) process.stdout.write(`warning: ${warning}\n`);
for (const problem of problems) process.stdout.write(`error: ${problem}\n`);
process.stdout.write(
  `${String(flows.length)} files, ${String(checkedIds)} ids checked, ` +
    `${String(problems.length)} errors, ${String(warnings.length)} warnings\n`,
);
process.exit(problems.length === 0 ? 0 : 1);
