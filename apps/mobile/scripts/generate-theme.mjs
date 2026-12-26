// Turns design-system/tokens.json (W3C DTCG) into a typed module the app can import, and into the
// Kotlin and Swift sources the signer module's native screens use.
// Usage: node apps/mobile/scripts/generate-theme.mjs [--check]

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

import { kotlinSource, swiftSource } from './native-tokens.mjs';

const SIGNER_MODULE = '../modules/signer';
const DEFAULT_PATHS = {
  tokensPath: fileURLToPath(new URL('../../../design-system/tokens.json', import.meta.url)),
  outPath: fileURLToPath(new URL('../src/theme/tokens.generated.ts', import.meta.url)),
  kotlinPath: fileURLToPath(
    new URL(
      `${SIGNER_MODULE}/android/src/main/java/app/vigil/signer/ui/Tokens.kt`,
      import.meta.url,
    ),
  ),
  swiftPath: fileURLToPath(new URL(`${SIGNER_MODULE}/ios/UI/Tokens.swift`, import.meta.url)),
};

const HEADER =
  '// Generated from design-system/tokens.json by apps/mobile/scripts/generate-theme.mjs.\n' +
  '// Do not edit by hand: change the tokens and run the script again.\n\n';

const ALIAS = /^\{([^{}]+)\}$/;
const HEX_COLOR = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const PX = /^(-?\d+(?:\.\d+)?)px$/;
const EM = /^(-?\d+(?:\.\d+)?)em$/;
const DURATION = /^(\d+(?:\.\d+)?)(ms|s)$/;
const NUMERIC_KEY = /^\d+(?:\.\d+)?$/;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const TYPOGRAPHY_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight'];

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isToken(node) {
  return isObject(node) && '$value' in node;
}

function childKeys(node) {
  return Object.keys(node).filter((key) => !key.startsWith('$'));
}

// Rounds away floating point noise such as -0.035 * 18 = -0.6300000000000001.
function round3(value) {
  return Math.round(value * 1000) / 1000 || 0;
}

function fail(path, message) {
  throw new Error(`Token ${path}: ${message}`);
}

function indexTokens(tree) {
  const tokens = new Map();
  const groups = new Set();
  const walk = (node, path, inheritedType) => {
    const type = typeof node.$type === 'string' ? node.$type : inheritedType;
    if (isToken(node)) {
      tokens.set(path.join('.'), { raw: node.$value, type });
      return;
    }
    if (path.length > 0) groups.add(path.join('.'));
    for (const key of childKeys(node)) {
      const child = node[key];
      if (!isObject(child)) fail([...path, key].join('.'), 'is neither a token nor a group');
      walk(child, [...path, key], type);
    }
  };
  walk(tree, [], undefined);
  return { tokens, groups };
}

function createResolver({ tokens, groups }) {
  const lookup = (owner, reference, chain) => {
    if (chain.includes(reference)) {
      fail(owner, `alias cycle ${[...chain, reference].join(' -> ')}`);
    }
    const target = tokens.get(reference);
    if (target === undefined) {
      const reason = groups.has(reference) ? 'points at a group, not a token' : 'does not exist';
      fail(owner, `alias {${reference}} ${reason}`);
    }
    return target;
  };

  const resolveValue = (owner, value, chain) => {
    if (typeof value === 'string') {
      const match = ALIAS.exec(value);
      if (match === null) return value;
      const reference = match[1];
      const target = lookup(owner, reference, chain);
      return resolveValue(owner, target.raw, [...chain, reference]);
    }
    if (Array.isArray(value)) return value.map((item) => resolveValue(owner, item, chain));
    if (isObject(value)) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, resolveValue(owner, item, chain)]),
      );
    }
    return value;
  };

  // A token without its own $type takes the type of the token it aliases.
  const resolveType = (owner, token, chain) => {
    if (token.type !== undefined) return token.type;
    const match = typeof token.raw === 'string' ? ALIAS.exec(token.raw) : null;
    if (match === null) fail(owner, 'has no $type');
    const reference = match[1];
    return resolveType(owner, lookup(owner, reference, chain), [...chain, reference]);
  };

  return (path) => {
    const token = tokens.get(path);
    return {
      type: resolveType(path, token, [path]),
      value: resolveValue(path, token.raw, [path]),
    };
  };
}

function toColor(path, value) {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    fail(path, `expected a #RRGGBB or #RRGGBBAA colour, got ${JSON.stringify(value)}`);
  }
  return value;
}

function toPx(path, value) {
  const match = typeof value === 'string' ? PX.exec(value) : null;
  if (match === null) fail(path, `expected a px dimension, got ${JSON.stringify(value)}`);
  return Number(match[1]);
}

function toNumber(path, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(path, `expected a number, got ${JSON.stringify(value)}`);
  }
  return value;
}

function toMilliseconds(path, value) {
  const match = typeof value === 'string' ? DURATION.exec(value) : null;
  if (match === null) fail(path, `expected a duration in ms or s, got ${JSON.stringify(value)}`);
  const amount = Number(match[1]);
  return round3(match[2] === 's' ? amount * 1000 : amount);
}

function toCubicBezier(path, value) {
  const valid =
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((item) => typeof item === 'number' && Number.isFinite(item)) &&
    value[0] >= 0 &&
    value[0] <= 1 &&
    value[2] >= 0 &&
    value[2] <= 1;
  if (!valid) fail(path, `expected [x1, y1, x2, y2] with x in 0..1, got ${JSON.stringify(value)}`);
  return value;
}

// React Native takes a single family name; the web fallbacks after it do not apply.
function toFontFamily(path, value) {
  const family = Array.isArray(value) ? value[0] : value;
  if (typeof family !== 'string' || family === '') {
    fail(path, `expected a font family name, got ${JSON.stringify(value)}`);
  }
  return family;
}

// React Native's TextStyle only accepts numeric weights as strings.
function toFontWeight(path, value) {
  if (!Number.isInteger(value) || value < 1 || value > 1000) {
    fail(path, `expected a numeric font weight from 1 to 1000, got ${JSON.stringify(value)}`);
  }
  return String(value);
}

function toTypography(path, value) {
  if (!isObject(value)) fail(path, 'expected a typography object');
  const keys = Object.keys(value).sort();
  if (keys.join() !== TYPOGRAPHY_KEYS.join()) {
    fail(path, `expected exactly ${TYPOGRAPHY_KEYS.join(', ')}, got ${keys.join(', ')}`);
  }
  const fontSize = toPx(`${path}.fontSize`, value.fontSize);
  const lineHeight = toNumber(`${path}.lineHeight`, value.lineHeight);
  const spacing = value.letterSpacing;
  const em = typeof spacing === 'string' ? EM.exec(spacing) : null;
  return {
    fontFamily: toFontFamily(`${path}.fontFamily`, value.fontFamily),
    fontSize,
    fontWeight: toFontWeight(`${path}.fontWeight`, value.fontWeight),
    // React Native line height and letter spacing are absolute, not relative to font size.
    letterSpacing:
      em === null ? toPx(`${path}.letterSpacing`, spacing) : round3(Number(em[1]) * fontSize),
    lineHeight: Math.round(fontSize * lineHeight),
  };
}

const CONVERTERS = {
  color: toColor,
  cubicBezier: toCubicBezier,
  dimension: toPx,
  duration: toMilliseconds,
  fontFamily: toFontFamily,
  fontWeight: toFontWeight,
  number: toNumber,
  typography: toTypography,
};

function convert(path, { type, value }) {
  if (!Object.hasOwn(CONVERTERS, type)) fail(path, `unknown $type ${JSON.stringify(type)}`);
  return CONVERTERS[type](path, value);
}

function compareKeys(a, b) {
  const aNumeric = NUMERIC_KEY.test(a);
  const bNumeric = NUMERIC_KEY.test(b);
  if (aNumeric && bNumeric) return Number(a) - Number(b);
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function quote(text) {
  return `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

function emit(value, indent) {
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return `[${value.map((item) => emit(item, indent)).join(', ')}]`;
  const inner = `${indent}  `;
  const lines = Object.keys(value)
    .sort(compareKeys)
    .map(
      (key) => `${inner}${IDENTIFIER.test(key) ? key : quote(key)}: ${emit(value[key], inner)},`,
    );
  return `{\n${lines.join('\n')}\n${indent}}`;
}

function buildTheme(tree) {
  const resolve = createResolver(indexTokens(tree));
  const build = (node, path) => {
    if (isToken(node)) return convert(path.join('.'), resolve(path.join('.')));
    return Object.fromEntries(
      childKeys(node).map((key) => [key, build(node[key], [...path, key])]),
    );
  };
  return build(tree, []);
}

export function generate(tree) {
  return `${HEADER}export const tokens = ${emit(buildTheme(tree), '')} as const;\n`;
}

export function generateKotlin(tree) {
  return kotlinSource(buildTheme(tree));
}

export function generateSwift(tree) {
  return swiftSource(buildTheme(tree));
}

function readIfExists(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

export function main(args, paths = DEFAULT_PATHS, stderr = process.stderr) {
  const check = args.length === 1 && args[0] === '--check';
  if (args.length > 0 && !check) {
    stderr.write(`Unknown arguments: ${args.join(' ')}. Usage: generate-theme.mjs [--check]\n`);
    return 1;
  }

  let outputs;
  try {
    const tree = JSON.parse(readFileSync(paths.tokensPath, 'utf8'));
    outputs = [
      [paths.outPath, generate(tree)],
      [paths.kotlinPath, generateKotlin(tree)],
      [paths.swiftPath, generateSwift(tree)],
    ];
  } catch (error) {
    stderr.write(`Could not generate the theme from ${paths.tokensPath}: ${error.message}\n`);
    return 1;
  }

  if (check) {
    const stale = outputs.filter(([path, output]) => readIfExists(path) !== output);
    for (const [path] of stale) {
      stderr.write(
        `${path} is out of date with ${paths.tokensPath}. ` +
          'Run node apps/mobile/scripts/generate-theme.mjs and commit the result.\n',
      );
    }
    return stale.length === 0 ? 0 : 1;
  }

  for (const [path, output] of outputs) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, output);
  }
  return 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
