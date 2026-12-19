import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { generateKotlin, generateSwift } from './generate-theme.mjs';

const repoTokens = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../design-system/tokens.json', import.meta.url)),
    'utf8',
  ),
);
const clone = (value) => JSON.parse(JSON.stringify(value));
const kotlin = generateKotlin(repoTokens);
const swift = generateSwift(repoTokens);

describe('palette', () => {
  test('writes Android colours as #AARRGGBB under the names the views use', () => {
    assert.match(kotlin, /val canvas = Color\.parseColor\("#000000"\)/);
    assert.match(kotlin, /val surface1 = Color\.parseColor\("#121212"\)/);
    assert.match(kotlin, /val hairline = Color\.parseColor\("#12FFFFFF"\)/);
    assert.match(kotlin, /val safeBackground = Color\.parseColor\("#2434D35A"\)/);
    assert.match(kotlin, /val onPrimary = Color\.parseColor\("#000000"\)/);
    assert.match(kotlin, /val confirm = Color\.parseColor\("#34D35A"\)/);
    assert.match(kotlin, /val textDisabled = Color\.parseColor\("#4A4A50"\)/);
    assert.match(kotlin, /val borderControl = Color\.parseColor\("#6E6E75"\)/);
  });

  test('writes iOS colours as 0xRRGGBB, with alpha last when there is one', () => {
    assert.match(swift, /static let canvas = Color\(hex: 0x000000\)/);
    assert.match(swift, /static let hairline = Color\(hex: 0xFFFFFF12, alpha: true\)/);
    assert.match(swift, /static let dangerBackground = Color\(hex: 0xFF4D4D24, alpha: true\)/);
    assert.match(swift, /static let onConfirm = Color\(hex: 0x000000\)/);
    assert.match(swift, /static let info = Color\(hex: 0x4C8DFF\)/);
  });

  test('every semantic colour in the tokens is emitted on both platforms', () => {
    const count = (source, pattern) => [...source.matchAll(pattern)].length;
    let expected = 0;
    for (const group of Object.values(repoTokens.semantic)) {
      if (typeof group !== 'object' || group.$value !== undefined) continue;
      expected += Object.keys(group).filter((key) => !key.startsWith('$')).length;
    }
    assert.equal(count(kotlin, /val \w+ = Color\.parseColor/g), expected);
    assert.equal(count(swift, /static let \w+ = Color\(hex:/g), expected);
  });

  test('fails when two tokens would get the same name', () => {
    const tokens = clone(repoTokens);
    tokens.semantic.status.safeBackground = { $value: '{color.green.alpha}' };
    assert.throws(() => generateKotlin(tokens), /safeBackground/);
    assert.throws(() => generateSwift(tokens), /safeBackground/);
  });
});

describe('lengths', () => {
  test('keeps the radius, spacing and size names already in use', () => {
    assert.match(kotlin, /const val XS = 10\n/);
    assert.match(kotlin, /const val XL = 28\n/);
    assert.match(kotlin, /const val S1 = 4\n/);
    assert.match(kotlin, /const val S8 = 32\n/);
    assert.match(kotlin, /const val GUTTER = 16\n/);
    assert.match(kotlin, /const val SECTION_GAP = 24\n/);
    assert.match(kotlin, /const val BUTTON_LG = 56\n/);
    assert.match(swift, /static let xs: CGFloat = 10\n/);
    assert.match(swift, /static let s8: CGFloat = 32\n/);
    assert.match(swift, /static let gutter: CGFloat = 16\n/);
    assert.match(swift, /static let sectionGap: CGFloat = 24\n/);
    assert.match(swift, /static let buttonLg: CGFloat = 56\n/);
  });

  test('names half steps with an underscore', () => {
    assert.match(kotlin, /const val S0_5 = 2\n/);
    assert.match(swift, /static let s0_5: CGFloat = 2\n/);
  });

  test('takes the touch target of its own platform only', () => {
    assert.match(kotlin, /const val TOUCH_MIN = 48\n/);
    assert.match(swift, /static let touchMin: CGFloat = 44\n/);
    assert.doesNotMatch(kotlin, /TOUCH_MIN_(IOS|ANDROID)/);
    assert.doesNotMatch(swift, /touchMin: CGFloat = 48/);
  });

  test('writes the opacity tokens', () => {
    assert.match(kotlin, /const val DISABLED_ALPHA = 0\.35f\n/);
    assert.match(kotlin, /const val SCRIM_ALPHA = 0\.5f\n/);
    assert.match(swift, /static let disabledOpacity: Double = 0\.35\n/);
    assert.match(swift, /static let scrim: Double = 0\.5\n/);
  });

  test('refuses a fractional length on Android', () => {
    const tokens = clone(repoTokens);
    tokens.radius.xs = { $value: '10.5px' };
    assert.throws(() => generateKotlin(tokens), /radius\.xs/);
    assert.match(generateSwift(tokens), /static let xs: CGFloat = 10\.5\n/);
  });

  test('fails when a group the native files need is missing', () => {
    const tokens = clone(repoTokens);
    delete tokens.radius;
    assert.throws(() => generateKotlin(tokens), /radius/);
    assert.throws(() => generateSwift(tokens), /radius/);
  });
});

describe('type scale', () => {
  test('writes sizes and line heights for sp on Android', () => {
    assert.match(kotlin, /val body = TypeStyle\(16f, 400, 22f, -0\.01f\)/);
    assert.match(kotlin, /val displayLg = TypeStyle\(52f, 600, 56f, -0\.035f\)/);
    assert.match(kotlin, /val subhead = TypeStyle\(14f, 400, 20f, -0\.01f\)/);
  });

  test('maps every token to a Dynamic Type style on iOS', () => {
    assert.match(swift, /static let displayLg = TypeStyle\(.*size: 52.*textStyle: \.largeTitle\)/);
    assert.match(swift, /static let title1 = TypeStyle\(.*textStyle: \.title1\)/);
    assert.match(swift, /static let subhead = TypeStyle\(.*textStyle: \.subheadline\)/);
    assert.match(swift, /static let caption = TypeStyle\(.*textStyle: \.caption1\)/);
    assert.match(
      swift,
      /static let body = TypeStyle\(size: 16, weight: \.regular, lineHeight: 22, letterSpacing: -0\.01, textStyle: \.body\)/,
    );
  });

  test('a token with no known name takes the closest text style by size', () => {
    const tokens = clone(repoTokens);
    tokens.typography['legal-note'] = clone(tokens.typography.caption);
    tokens.typography['legal-note'].$value.fontSize = '11px';
    assert.match(
      generateSwift(tokens),
      /static let legalNote = TypeStyle\(.*size: 11.*textStyle: \.caption2\)/,
    );
  });

  test('fails on a weight iOS has no name for', () => {
    const tokens = clone(repoTokens);
    tokens.font.weight.medium.$value = 450;
    assert.throws(() => generateSwift(tokens), /450/);
  });
});

describe('motion', () => {
  test('writes every spring with its mass', () => {
    assert.match(kotlin, /val snappy = Spring\(520f, 36f, 1f\)/);
    assert.match(kotlin, /val shake = Spring\(700f, 7f, 1f\)/);
    assert.match(kotlin, /val blink = Spring\(1100f, 42f, 1f\)/);
    assert.match(
      swift,
      /static let shake = Animation\.interpolatingSpring\(mass: 1, stiffness: 700, damping: 7\)/,
    );
    assert.match(
      swift,
      /static let smooth = Animation\.interpolatingSpring\(mass: 1, stiffness: 320, damping: 32\)/,
    );
  });

  test('writes durations and press scales', () => {
    assert.match(kotlin, /const val REDUCED_MILLIS = 150L\n/);
    assert.match(kotlin, /const val REDUCED_FADE_MILLIS = Durations\.REDUCED_MILLIS\n/);
    assert.match(kotlin, /const val HOLD_TO_CONFIRM_MILLIS = 1200L\n/);
    assert.match(kotlin, /const val SCALE_MIN = 0\.94f\n/);
    assert.match(swift, /static let reducedSeconds = 0\.15\n/);
    assert.match(swift, /static let holdSeconds = 1\.2\n/);
    assert.match(swift, /static let scaleMin: CGFloat = 0\.94\n/);
  });
});

describe('typeface', () => {
  test('names the bundled font file of every weight on Android', () => {
    assert.match(
      kotlin,
      /val files = mapOf\(400 to "fonts\/Geist-Regular\.ttf", 500 to "fonts\/Geist-Medium\.ttf", 600 to "fonts\/Geist-SemiBold\.ttf"\)/,
    );
  });

  test('draws the type scale in the bundled face on iOS, with the system face as fallback', () => {
    assert.match(swift, /\.semibold: "Geist-SemiBold"/);
    assert.match(swift, /metrics\.scaledFont\(for: Fonts\.face\(size: size, weight: weight\)\)/);
  });

  test('refuses a weight with no bundled file', () => {
    const tree = clone(repoTokens);
    tree.font.weight.bold = { $value: 700 };
    assert.throws(() => generateKotlin(tree), /no bundled Geist file for weight 700/);
  });
});

describe('spring mass', () => {
  test('divides the stiffness by the mass for SpringForce, which has no mass', () => {
    assert.match(kotlin, /val forceStiffness: Float\n {4}get\(\) = stiffness \/ mass/);
    assert.match(kotlin, /val heavy = Spring\(220f, 30f, 1\.6f\)/);
  });
});

describe('output', () => {
  test('starts with a header that points at the source and the script', () => {
    for (const source of [kotlin, swift]) {
      assert.match(
        source,
        /Generated from design-system\/tokens\.json by apps\/mobile\/scripts\/generate-theme\.mjs\./,
      );
    }
  });

  test('is identical on repeated runs and ignores key order', () => {
    assert.equal(generateKotlin(clone(repoTokens)), kotlin);
    assert.equal(generateSwift(clone(repoTokens)), swift);
  });

  test('has no floating point noise in any number', () => {
    assert.doesNotMatch(kotlin + swift, /\d\.\d{5,}/);
  });
});
