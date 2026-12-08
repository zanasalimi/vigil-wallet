// Every code in the reason registry needs a plain sentence on both platforms, so a code the
// core raises is never shown as nothing. The registry in the contract document is the source.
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
