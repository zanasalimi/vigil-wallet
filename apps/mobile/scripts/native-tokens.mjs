// Writes the design tokens as Kotlin and Swift sources for the signer module's native screens,
// which are drawn outside the React theme. The input is the converted token tree that
// generate-theme.mjs builds, so aliases are already resolved.

const HEADER =
  '// Generated from design-system/tokens.json by apps/mobile/scripts/generate-theme.mjs.\n' +
  '// Do not edit by hand: change the tokens and run the script again.';

// Names the views already use, which a rule over the token paths would not produce.
const PALETTE_NAMES = {
  'border.hairline': 'hairline',
  'action.on-primary': 'onPrimary',
  'action.on-secondary': 'onSecondary',
  'action.destructive': 'destructive',
  'action.on-destructive': 'onDestructive',
  'action.confirm': 'confirm',
  'action.on-confirm': 'onConfirm',
};
const BARE_PALETTE_GROUPS = new Set(['background', 'status']);

// The Dynamic Type style each token is named after. A token added later takes the style
// whose default size is closest.
const TEXT_STYLES = {
  'display-lg': 'largeTitle',
  display: 'largeTitle',
  'display-md': 'largeTitle',
  'title-1': 'title1',
  'title-2': 'title2',
  'title-3': 'title3',
  headline: 'headline',
  body: 'body',
  callout: 'callout',
  subhead: 'subheadline',
  footnote: 'footnote',
  caption: 'caption1',
};
const TEXT_STYLE_SIZES = [
  ['largeTitle', 34],
  ['title1', 28],
  ['title2', 22],
  ['title3', 20],
  ['headline', 17],
  ['body', 17],
  ['callout', 16],
  ['subheadline', 15],
  ['footnote', 13],
  ['caption1', 12],
  ['caption2', 11],
];
const UI_FONT_WEIGHTS = {
  100: 'ultraLight',
  200: 'thin',
  300: 'light',
  400: 'regular',
  500: 'medium',
  600: 'semibold',
  700: 'bold',
  800: 'heavy',
  900: 'black',
};

const KOTLIN_TYPES = `/** A text style from the type scale. Sizes are sp, so they follow the system font scale. */
internal data class TypeStyle(
  val size: Float,
  val weight: Int,
  val lineHeight: Float,
  /** In em, as in the tokens; TextView.setLetterSpacing takes the same unit. */
  val letterSpacing: Float,
)

/** One spring from the motion tokens, as the stiffness and damping ratio Android's SpringForce takes. */
internal data class Spring(val stiffness: Float, val damping: Float, val mass: Float = 1f) {
  /** SpringForce assumes a unit mass, so a heavier spring is the same one with its stiffness divided by the mass. */
  val forceStiffness: Float
    get() = stiffness / mass

  val dampingRatio: Float
    get() = damping / (2f * kotlin.math.sqrt(stiffness * mass))
}`;

const SWIFT_PRELUDE = `import SwiftUI
import UIKit
`;

const SWIFT_COLOR = `extension Color {
  /// 0xRRGGBB, or 0xRRGGBBAA when \`alpha\` is true.
  init(hex: UInt32, alpha: Bool = false) {
    let a = alpha ? Double(hex & 0xff) / 255 : 1
    let rgb = alpha ? hex >> 8 : hex
    self.init(
      .sRGB, red: Double(rgb >> 16 & 0xff) / 255, green: Double(rgb >> 8 & 0xff) / 255,
      blue: Double(rgb & 0xff) / 255, opacity: a)
  }
}`;

const SWIFT_TYPE_STYLE = `/// A text style from the type scale. \`size\` is the design size at the default text size; the
/// text style makes it follow the user's Dynamic Type setting.
struct TypeStyle {
  let size: CGFloat
  let weight: UIFont.Weight
  let lineHeight: CGFloat
  /// In em, as in the tokens.
  let letterSpacing: CGFloat
  let textStyle: UIFont.TextStyle

  private var metrics: UIFontMetrics { UIFontMetrics(forTextStyle: textStyle) }

  var uiFont: UIFont { metrics.scaledFont(for: Fonts.face(size: size, weight: weight)) }
  var font: Font { Font(uiFont as CTFont) }
  var scaledLineHeight: CGFloat { metrics.scaledValue(for: lineHeight) }
  var kern: CGFloat { letterSpacing * uiFont.pointSize }
}`;

// The file name suffix of each bundled weight, as the app's fonts plugin installs them. The same
// table names the React Native families in src/theme/fonts.ts.
const FONT_FILE_SUFFIXES = { 400: 'Regular', 500: 'Medium', 600: 'SemiBold' };
// Where the fonts plugin puts the files inside the Android app's assets.
const ANDROID_FONT_DIR = 'fonts';

function fail(path, message) {
  throw new Error(`Native tokens ${path}: ${message}`);
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function section(theme, path) {
  let node = theme;
  for (const key of path.split('.')) {
    node = isObject(node) ? node[key] : undefined;
  }
  if (!isObject(node) || Object.keys(node).length === 0) fail(path, 'is missing or empty');
  return node;
}

function words(key) {
  return key.split(/[-_]/);
}

function camel(key) {
  return words(key)
    .map((word, index) => (index === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('');
}

function upperSnake(key) {
  return words(key).join('_').toUpperCase();
}

// A numeric key such as 0.5 becomes the step name s0_5.
function stepName(key) {
  return `s${key.replace('.', '_')}`;
}

function round4(value) {
  return Math.round(value * 10000) / 10000 || 0;
}

// Numeric keys first, by value, then the rest in the order the tokens file gives them.
function ordered(keys) {
  const numeric = (key) => /^\d+(?:\.\d+)?$/.test(key);
  return [
    ...keys.filter(numeric).sort((a, b) => Number(a) - Number(b)),
    ...keys.filter((key) => !numeric(key)),
  ];
}

// Two tokens that end up with the same identifier would silently shadow each other.
function unique(owner, entries) {
  for (const field of ['name', 'kotlin', 'swift']) {
    const seen = new Set();
    for (const name of entries
      .map((entry) => entry[field])
      .filter((value) => value !== undefined)) {
      if (seen.has(name)) fail(owner, `two tokens are named ${name}`);
      seen.add(name);
    }
  }
  return entries;
}

function paletteEntries(theme) {
  const semantic = section(theme, 'semantic');
  const entries = [];
  for (const group of Object.keys(semantic)) {
    for (const [key, hex] of Object.entries(semantic[group])) {
      const path = `${group}.${key}`;
      if (typeof hex !== 'string') fail(`semantic.${path}`, 'expected a colour');
      const bare = BARE_PALETTE_GROUPS.has(group) ? key : `${group}-${key}`;
      const name = PALETTE_NAMES[path] ?? camel(bare.replace(/-bg$/, '-background'));
      entries.push({ name, hex });
    }
  }
  return unique('palette', entries);
}

function androidColor(hex) {
  const digits = hex.slice(1).toUpperCase();
  return digits.length === 8 ? `#${digits.slice(6)}${digits.slice(0, 6)}` : `#${digits}`;
}

function swiftColor(hex) {
  const digits = hex.slice(1).toUpperCase();
  return digits.length === 8 ? `Color(hex: 0x${digits}, alpha: true)` : `Color(hex: 0x${digits})`;
}

function radiusEntries(theme) {
  const radius = section(theme, 'radius');
  return unique(
    'radius',
    Object.keys(radius).map((key) => ({
      path: `radius.${key}`,
      kotlin: upperSnake(key),
      swift: camel(key),
      value: radius[key],
    })),
  );
}

function spaceEntries(theme) {
  const space = section(theme, 'space');
  return unique(
    'space',
    ordered(Object.keys(space)).map((key) => {
      const numeric = /^\d+(?:\.\d+)?$/.test(key);
      const alias = key === 'screen-gutter' ? 'gutter' : key;
      const swift = numeric ? stepName(key) : camel(alias);
      return {
        path: `space.${key}`,
        kotlin: numeric ? swift.toUpperCase() : upperSnake(alias),
        swift,
        value: space[key],
      };
    }),
  );
}

function sizeEntries(theme, platform) {
  const size = section(theme, 'size');
  const entries = [];
  for (const key of Object.keys(size)) {
    const touch = /^touch-min-(ios|android)$/.exec(key);
    if (touch !== null && touch[1] !== platform) continue;
    const name = touch === null ? key : 'touch-min';
    entries.push({
      path: `size.${key}`,
      kotlin: upperSnake(name),
      swift: camel(name),
      value: size[key],
    });
  }
  return unique('size', entries);
}

function opacityEntries(theme) {
  const opacity = section(theme, 'opacity');
  return unique(
    'opacity',
    Object.keys(opacity).map((key) => ({
      path: `opacity.${key}`,
      kotlin: `${upperSnake(key)}_ALPHA`,
      swift: key === 'scrim' ? 'scrim' : `${camel(key)}Opacity`,
      value: opacity[key],
    })),
  );
}

function pressEntries(theme) {
  const press = section(theme, 'motion.press');
  return Object.keys(press).map((key) => ({
    path: `motion.press.${key}`,
    kotlin: upperSnake(key),
    swift: camel(key),
    value: press[key],
  }));
}

function durationEntries(theme) {
  const duration = section(theme, 'motion.duration');
  return Object.keys(duration).map((key) => ({
    path: `motion.duration.${key}`,
    key,
    value: duration[key],
  }));
}

function springEntries(theme) {
  const spring = section(theme, 'motion.spring');
  return unique(
    'motion.spring',
    Object.keys(spring).map((key) => {
      const { stiffness, damping, mass } = spring[key];
      for (const [part, value] of Object.entries({ stiffness, damping, mass })) {
        if (typeof value !== 'number') fail(`motion.spring.${key}`, `${part} is not a number`);
      }
      return { name: camel(key), stiffness, damping, mass };
    }),
  );
}

function typographyEntries(theme) {
  const typography = section(theme, 'typography');
  return unique(
    'typography',
    Object.keys(typography).map((key) => {
      const { fontSize, fontWeight, lineHeight, letterSpacing } = typography[key];
      return {
        key,
        name: camel(key),
        size: fontSize,
        weight: Number(fontWeight),
        lineHeight,
        letterSpacing: round4(letterSpacing / fontSize),
      };
    }),
  );
}

function fontEntries(theme) {
  const family = section(theme, 'font.family').sans;
  if (typeof family !== 'string' || family.length === 0) fail('font.family.sans', 'is missing');
  const weights = Object.values(section(theme, 'font.weight'))
    .map(Number)
    .sort((a, b) => a - b);
  return {
    family,
    files: weights.map((weight) => {
      const suffix = FONT_FILE_SUFFIXES[weight];
      if (suffix === undefined)
        fail('font.weight', `no bundled ${family} file for weight ${weight}`);
      return { weight, name: `${family}-${suffix}` };
    }),
  };
}

function textStyle(entry) {
  const known = TEXT_STYLES[entry.key];
  if (known !== undefined) return known;
  const distance = ([, size]) => Math.abs(size - entry.size);
  return TEXT_STYLE_SIZES.reduce((best, item) =>
    distance(item) < distance(best) ? item : best,
  )[0];
}

function uiFontWeight(entry) {
  const name = UI_FONT_WEIGHTS[entry.weight];
  if (name === undefined) fail(`typography.${entry.key}`, `no iOS font weight for ${entry.weight}`);
  return name;
}

function wholeNumber(entry) {
  if (!Number.isInteger(entry.value)) {
    fail(entry.path, `expected a whole number for Android, got ${entry.value}`);
  }
  return entry.value;
}

function millis(value) {
  return `${value}L`;
}

function seconds(value) {
  return Number((value / 1000).toFixed(3));
}

function kotlinObject(name, lines) {
  return `internal object ${name} {\n${lines.map((line) => `  ${line}`).join('\n')}\n}`;
}

export function kotlinSource(theme) {
  const palette = paletteEntries(theme);
  const sizes = sizeEntries(theme, 'android');
  const opacity = opacityEntries(theme);
  const types = typographyEntries(theme);
  const fonts = fontEntries(theme);
  const durations = durationEntries(theme);
  const reduced = durations.find((entry) => entry.key === 'reduced');
  if (reduced === undefined) fail('motion.duration.reduced', 'is missing');

  const blocks = [
    `package app.vigil.signer.ui\n\nimport android.graphics.Color\n\n${HEADER}`,
    kotlinObject(
      'Palette',
      palette.map(({ name, hex }) => `val ${name} = Color.parseColor("${androidColor(hex)}")`),
    ),
    kotlinObject(
      'Radius',
      radiusEntries(theme).map((entry) => `const val ${entry.kotlin} = ${wholeNumber(entry)}`),
    ),
    kotlinObject(
      'Space',
      spaceEntries(theme).map((entry) => `const val ${entry.kotlin} = ${wholeNumber(entry)}`),
    ),
    kotlinObject('Sizes', [
      ...sizes.map((entry) => `const val ${entry.kotlin} = ${wholeNumber(entry)}`),
      ...opacity.map((entry) => `const val ${entry.kotlin} = ${entry.value}f`),
    ]),
    kotlinObject(
      'Press',
      pressEntries(theme).map((entry) => `const val ${entry.kotlin} = ${entry.value}f`),
    ),
    KOTLIN_TYPES,
    `/** The typeface of the type scale, as the font files the app bundles: one file per weight. */\n${kotlinObject(
      'Fonts',
      [
        `const val FAMILY = "${fonts.family}"`,
        `val files = mapOf(${fonts.files
          .map(({ weight, name }) => `${weight} to "${ANDROID_FONT_DIR}/${name}.ttf"`)
          .join(', ')})`,
      ],
    )}`,
    kotlinObject(
      'Typography',
      types.map(
        (entry) =>
          `val ${entry.name} = TypeStyle(${entry.size}f, ${entry.weight}, ${entry.lineHeight}f, ${entry.letterSpacing}f)`,
      ),
    ),
    kotlinObject(
      'Durations',
      durations
        .filter((entry) => entry.key !== 'reduced')
        .map((entry) => `const val ${upperSnake(entry.key)}_MILLIS = ${millis(entry.value)}`)
        .concat(`const val REDUCED_MILLIS = ${millis(reduced.value)}`),
    ),
    kotlinObject('Springs', [
      ...springEntries(theme).map(
        (entry) =>
          `val ${entry.name} = Spring(${entry.stiffness}f, ${entry.damping}f, ${entry.mass}f)`,
      ),
      'const val REDUCED_FADE_MILLIS = Durations.REDUCED_MILLIS',
    ]),
  ];
  return `${blocks.join('\n\n')}\n`;
}

function swiftEnum(name, lines) {
  return `enum ${name} {\n${lines.map((line) => (line === '' ? '' : `  ${line}`)).join('\n')}\n}`;
}

export function swiftSource(theme) {
  const palette = paletteEntries(theme);
  const sizes = sizeEntries(theme, 'ios');
  const opacity = opacityEntries(theme);
  const types = typographyEntries(theme);
  const fonts = fontEntries(theme);
  const durations = durationEntries(theme);
  const length = (entry) => `static let ${entry.swift}: CGFloat = ${entry.value}`;

  const blocks = [
    `${SWIFT_PRELUDE}\n${HEADER}`,
    SWIFT_COLOR,
    swiftEnum(
      'Palette',
      palette.map(({ name, hex }) => `static let ${name} = ${swiftColor(hex)}`),
    ),
    swiftEnum('Radius', radiusEntries(theme).map(length)),
    swiftEnum('Space', spaceEntries(theme).map(length)),
    swiftEnum('Size', [
      ...sizes.map(length),
      ...opacity.map((entry) => `static let ${entry.swift}: Double = ${entry.value}`),
    ]),
    swiftEnum('Press', pressEntries(theme).map(length)),
    `/// The typeface of the type scale, by the PostScript names of the font files the app bundles.\n${swiftEnum(
      'Fonts',
      [
        `static let family = "${fonts.family}"`,
        `static let names: [UIFont.Weight: String] = [${fonts.files
          .map(({ weight, name }) => `.${UI_FONT_WEIGHTS[weight]}: "${name}"`)
          .join(', ')}]`,
        '',
        '/// The bundled face for a weight, or the system face when the file is not in the app.',
        'static func face(size: CGFloat, weight: UIFont.Weight) -> UIFont {',
        '  names[weight].flatMap { UIFont(name: $0, size: size) } ?? .systemFont(ofSize: size, weight: weight)',
        '}',
      ],
    )}`,
    SWIFT_TYPE_STYLE,
    swiftEnum(
      'Typography',
      types.map(
        (entry) =>
          `static let ${entry.name} = TypeStyle(size: ${entry.size}, weight: .${uiFontWeight(entry)}, ` +
          `lineHeight: ${entry.lineHeight}, letterSpacing: ${entry.letterSpacing}, ` +
          `textStyle: .${textStyle(entry)})`,
      ),
    ),
    swiftEnum('Motion', [
      ...durations.map((entry) => {
        const name = entry.key === 'hold-to-confirm' ? 'hold' : camel(entry.key);
        return `static let ${name}Seconds = ${seconds(entry.value)}`;
      }),
      ...springEntries(theme).map(
        (entry) =>
          `static let ${entry.name} = Animation.interpolatingSpring(mass: ${entry.mass}, ` +
          `stiffness: ${entry.stiffness}, damping: ${entry.damping})`,
      ),
    ]),
  ];
  return `${blocks.join('\n\n')}\n`;
}
