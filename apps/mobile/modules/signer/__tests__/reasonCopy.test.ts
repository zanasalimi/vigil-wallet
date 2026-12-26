// Every code in the reason registry needs a plain sentence on both platforms, so a code the
// core raises is never shown as nothing. The registry in the contract document and the table in
// the core are the sources; the text is generated from apps/mobile/src/copy/native.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..', '..', '..', '..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

function registryCodes(): string[] {
  const document = read('docs/api/contracts.md');
  const start = document.indexOf('### Reason codes');
  const end = document.indexOf('The rules that combine codes', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const codes = [...document.slice(start, end).matchAll(/`([a-z0-9]+(?:_[a-z0-9]+)*)`/g)].map(
    (match) => match[1] ?? '',
  );
  return [...new Set(codes)];
}

// The core's table names each code and its level, which is what a person sees: refused, blocked
// (red) or a caution.
function coreCodes(): Map<string, string> {
  const source = read('crates/core/src/reason.rs');
  const codes = [...source.matchAll(/=> "([a-z0-9_]+)", (Refused|Red|Caution), (?:true|false);/g)];
  return new Map(codes.map((match) => [match[1] ?? '', match[2] ?? '']));
}

const nativeKeys = Object.keys(
  JSON.parse(read('apps/mobile/src/copy/native.json')) as Record<string, unknown>,
);

const kotlin = read('apps/mobile/modules/signer/android/src/main/java/app/vigil/signer/ui/Copy.kt');
const swift = read('apps/mobile/modules/signer/ios/UI/Copy.swift');

const kotlinCodes = new Set(
  [...kotlin.matchAll(/^\s+"([a-z0-9_]+)" to "/gm)].map((match) => match[1] ?? ''),
);
const swiftCodes = new Set(
  [...swift.matchAll(/^\s+"([a-z0-9_]+)": "/gm)].map((match) => match[1] ?? ''),
);

describe('reason copy', () => {
  const registry = registryCodes();

  it('reads a full registry', () => {
    expect(registry.length).toBeGreaterThan(70);
    for (const code of ['overlay_detected', 'intent_mismatch', 'unsupported_typed_data']) {
      expect(registry).toContain(code);
    }
  });

  it('has text for every code the core can return', () => {
    const core = coreCodes();
    expect(core.size).toBeGreaterThan(70);
    expect([...core.keys()].filter((code) => !kotlinCodes.has(code))).toEqual([]);
    expect([...core.keys()].filter((code) => !swiftCodes.has(code))).toEqual([]);
  });

  it('files each code under the group of its level', () => {
    const group: Record<string, string | undefined> = {
      Refused: 'refusal',
      Red: 'blocked',
      Caution: 'caution',
    };
    const misfiled = [...coreCodes()].filter(
      ([code, level]) => !nativeKeys.includes(`${group[level] ?? 'unknown'}.${code}`),
    );
    expect(misfiled).toEqual([]);
  });

  it('has a sentence on Android for every registry code', () => {
    expect(registry.filter((code) => !kotlinCodes.has(code))).toEqual([]);
  });

  it('has a sentence on iOS for every registry code', () => {
    expect(registry.filter((code) => !swiftCodes.has(code))).toEqual([]);
  });

  it('keeps the two platforms on the same set of codes', () => {
    expect([...kotlinCodes].filter((code) => !swiftCodes.has(code))).toEqual([]);
    expect([...swiftCodes].filter((code) => !kotlinCodes.has(code))).toEqual([]);
  });

  it('says the same thing on both platforms', () => {
    const sentence = (source: string, pattern: RegExp): Map<string, string> =>
      new Map([...source.matchAll(pattern)].map((match) => [match[1] ?? '', match[2] ?? '']));
    const android = sentence(kotlin, /^\s+"([a-z0-9_]+)" to "(.*)",$/gm);
    const ios = sentence(swift, /^\s+"([a-z0-9_]+)": "(.*)",$/gm);
    const differing = [...android]
      .filter(([code, text]) => ios.get(code) !== text)
      .map(([code]) => code);
    expect(differing).toEqual([]);
  });
});
