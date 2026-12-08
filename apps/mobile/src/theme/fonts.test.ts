import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fontFamilyFor, fontWeights } from './fonts';
import { theme } from './index';

const appRoot = join(__dirname, '..', '..');
const appJson = JSON.parse(readFileSync(join(appRoot, 'app.json'), 'utf8')) as {
  expo: { plugins: readonly (string | readonly [string, { fonts?: readonly string[] }])[] };
};

const fontPlugin = appJson.expo.plugins.find(
  (entry): entry is readonly [string, { fonts?: readonly string[] }] =>
    Array.isArray(entry) && entry[0] === 'expo-font',
);
const registered = (fontPlugin?.[1].fonts ?? []).map((path) => join(appRoot, path));

// Every family name the theme can emit: each typography token at its own weight, and
// each token overridden with every weight a component may ask for.
const emitted = new Set<string>();
for (const style of Object.values(theme.typography)) {
  emitted.add(fontFamilyFor(style.fontFamily, style.fontWeight));
  for (const weight of fontWeights) emitted.add(fontFamilyFor(style.fontFamily, weight));
}

describe('bundled fonts', () => {
  it('registers the fonts with the expo-font config plugin', () => {
    expect(fontPlugin).toBeDefined();
    expect(registered.length).toBeGreaterThan(0);
  });

  it.each([...emitted])('%s has a registered font file on disk', (family) => {
    const file = registered.find((path) => path.endsWith(`${family}.ttf`));
    expect(file).toBeDefined();
    expect(existsSync(file ?? '')).toBe(true);
  });

  it('ships the licence next to the fonts', () => {
    expect(existsSync(join(appRoot, 'assets', 'fonts', 'OFL.txt'))).toBe(true);
  });
});

describe('fontFamilyFor', () => {
  it.each([
    ['400', 'Geist-Regular'],
    ['500', 'Geist-Medium'],
    ['600', 'Geist-SemiBold'],
  ] as const)('maps weight %s to %s', (weight, family) => {
    expect(fontFamilyFor('Geist', weight)).toBe(family);
  });

  it('rejects a weight that is not bundled instead of falling back', () => {
    expect(() => fontFamilyFor('Geist', '700')).toThrow(/700/);
  });
});
