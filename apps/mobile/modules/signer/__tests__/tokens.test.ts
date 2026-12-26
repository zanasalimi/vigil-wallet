// The native screens are drawn outside the React theme, so their colours, lengths, type scale and
// springs are generated from design-system/tokens.json. These tests keep the generated files in
// step with the tokens and make sure every name the views use is still generated.
import { join } from 'node:path';

import {
  declarations,
  kotlinSources,
  kotlinUi,
  read,
  references,
  runGenerator,
  swiftSources,
  swiftUi,
} from '../../../test/nativeSources';

const kotlinTokens = declarations(read(join(kotlinUi, 'Tokens.kt')), 'kotlin');
const swiftTokens = declarations(read(join(swiftUi, 'Tokens.swift')), 'swift');

const kotlinObjects = [
  'Palette',
  'Radius',
  'Space',
  'Sizes',
  'Press',
  'Typography',
  'Durations',
  'Springs',
];
const swiftObjects = ['Palette', 'Radius', 'Space', 'Size', 'Press', 'Typography', 'Motion'];

describe('native design tokens', () => {
  it('match design-system/tokens.json, so a changed token needs a regenerate', () => {
    const result = runGenerator('generate-theme.mjs');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('declare every group the views read', () => {
    expect([...kotlinTokens.keys()]).toEqual(expect.arrayContaining(kotlinObjects));
    expect([...swiftTokens.keys()]).toEqual(expect.arrayContaining(swiftObjects));
  });

  it('declare every name the Android views use', () => {
    const used = references(kotlinSources(), kotlinObjects);
    const missing = [...used].flatMap(([object, names]) =>
      [...names]
        .filter((name) => !kotlinTokens.get(object)?.has(name))
        .map((name) => `${object}.${name}`),
    );
    expect([...used.values()].reduce((total, names) => total + names.size, 0)).toBeGreaterThan(30);
    expect(missing).toEqual([]);
  });

  it('declare every name the iOS views use', () => {
    const used = references(swiftSources(), swiftObjects);
    const missing = [...used].flatMap(([object, names]) =>
      [...names]
        .filter((name) => !swiftTokens.get(object)?.has(name))
        .map((name) => `${object}.${name}`),
    );
    expect([...used.values()].reduce((total, names) => total + names.size, 0)).toBeGreaterThan(30);
    expect(missing).toEqual([]);
  });
});
