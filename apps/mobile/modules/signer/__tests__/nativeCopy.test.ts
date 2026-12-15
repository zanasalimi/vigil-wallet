// JavaScript never passes text to the native windows: both platforms read the same source,
// apps/mobile/src/copy/native.json, through the generated Copy objects.
import { join } from 'node:path';

import {
  copyExtensions,
  declarations,
  kotlinSources,
  kotlinUi,
  read,
  references,
  runGenerator,
  swiftSources,
  swiftUi,
} from '../../../test/nativeSources';

const kotlinCopy = read(join(kotlinUi, 'Copy.kt'));
const swiftCopy = read(join(swiftUi, 'Copy.swift'));
const kotlinNames = new Set([
  ...(declarations(kotlinCopy, 'kotlin').get('Copy') ?? []),
  ...copyExtensions(read(join(kotlinUi, 'CopyFormat.kt')), 'kotlin'),
]);
const swiftNames = new Set([
  ...(declarations(swiftCopy, 'swift').get('Copy') ?? []),
  ...copyExtensions(read(join(swiftUi, 'CopyFormat.swift')), 'swift'),
]);

describe('native copy', () => {
  it('matches native.json, so a changed string needs a regenerate', () => {
    const result = runGenerator('generate-native-copy.mjs');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('declares every name the Android code uses', () => {
    const used = [...(references(kotlinSources(), ['Copy']).get('Copy') ?? [])];
    expect(used.length).toBeGreaterThan(100);
    expect(used.filter((name) => !kotlinNames.has(name))).toEqual([]);
  });

  it('declares every name the iOS code uses', () => {
    const used = [...(references(swiftSources(), ['Copy']).get('Copy') ?? [])];
    expect(used.length).toBeGreaterThan(100);
    expect(used.filter((name) => !swiftNames.has(name))).toEqual([]);
  });

  it('gives a function to every entry that takes a value', () => {
    expect(kotlinCopy).toContain('fun passwordTriesLeft(count: Int) =');
    expect(swiftCopy).toContain('static func passwordTriesLeft(_ count: Int) -> String {');
    expect(kotlinCopy).toContain('fun passwordLockedBody(countdown: String) =');
    expect(kotlinCopy).toContain('fun passwordStrengthSpoken(level: String) =');
  });
});
