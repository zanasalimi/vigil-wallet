// The native screens carry a small copy of the design tokens, because they are drawn outside
// the React theme. This keeps every colour, radius and spacing value in them equal to a value
// in design-system/tokens.json, so the two cannot drift apart.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..', '..', '..', '..');
const tokens: unknown = JSON.parse(
  readFileSync(join(root, 'design-system', 'tokens.json'), 'utf8'),
);

function leaves(node: unknown, found: string[] = []): string[] {
  if (typeof node !== 'object' || node === null) return found;
  const record = node as Record<string, unknown>;
  if (typeof record['$value'] === 'string') found.push(record['$value']);
  for (const [key, child] of Object.entries(record)) {
    if (!key.startsWith('$')) leaves(child, found);
  }
  return found;
}

const values = leaves(tokens);
const colours = new Set(
  values
    .filter((value) => /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value))
    .map((value) => value.slice(1).toUpperCase().padEnd(8, 'F')),
);
const lengths = new Set(
  values.filter((value) => /^\d+px$/.test(value)).map((value) => Number.parseInt(value, 10)),
);

const read = (path: string): string => readFileSync(join(__dirname, '..', path), 'utf8');

describe('native design tokens', () => {
  it('uses only token colours on Android', () => {
    const source = read('android/src/main/java/app/vigil/signer/ui/Tokens.kt');
    // Android writes alpha first: #AARRGGBB.
    const used = [...source.matchAll(/parseColor\("#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})"\)/g)].map(
      (match) => {
        const hex = (match[1] ?? '').toUpperCase();
        return hex.length === 8 ? hex.slice(2) + hex.slice(0, 2) : hex + 'FF';
      },
    );
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((hex) => !colours.has(hex))).toEqual([]);
  });

  it('uses only token colours on iOS', () => {
    const source = read('ios/UI/Tokens.swift');
    const used = [...source.matchAll(/Color\(hex: 0x([0-9A-Fa-f]{6,8})/g)].map((match) =>
      (match[1] ?? '').toUpperCase().padEnd(8, 'F'),
    );
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((hex) => !colours.has(hex))).toEqual([]);
  });

  it('uses only token radii, spacing and sizes on both platforms', () => {
    const kotlin = read('android/src/main/java/app/vigil/signer/ui/Tokens.kt');
    const swift = read('ios/UI/Tokens.swift');
    const kotlinNumbers = [
      ...kotlin.matchAll(
        /const val (?:XS|SM|MD|LG|XL|S\d|GUTTER|SECTION_GAP|TOUCH_MIN|BUTTON_MD|BUTTON_LG) = (\d+)/g,
      ),
    ];
    const swiftNumbers = [
      ...swift.matchAll(
        /static let (?:xs|sm|md|lg|xl|s\d|gutter|sectionGap|touchMin|buttonMd|buttonLg): CGFloat = (\d+)/g,
      ),
    ];
    expect(kotlinNumbers.length).toBeGreaterThan(10);
    expect(swiftNumbers.length).toBeGreaterThan(10);
    const unknown = [...kotlinNumbers, ...swiftNumbers]
      .map((match) => Number.parseInt(match[1] ?? '', 10))
      .filter((value) => !lengths.has(value));
    expect(unknown).toEqual([]);
  });
});
