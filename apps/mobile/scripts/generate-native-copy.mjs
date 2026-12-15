// Turns apps/mobile/src/copy/native.json into the Kotlin and Swift `Copy` objects the signer
// module's native screens read. The screens are drawn outside React, so JavaScript never hands
// them text; both platforms read the same source instead.
// Usage: node apps/mobile/scripts/generate-native-copy.mjs [--check]

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const SIGNER_MODULE = '../modules/signer';
const DEFAULT_PATHS = {
  sourcePath: fileURLToPath(new URL('../src/copy/native.json', import.meta.url)),
  kotlinPath: fileURLToPath(
    new URL(`${SIGNER_MODULE}/android/src/main/java/app/vigil/signer/ui/Copy.kt`, import.meta.url),
  ),
  swiftPath: fileURLToPath(new URL(`${SIGNER_MODULE}/ios/UI/Copy.swift`, import.meta.url)),
};

const HEADER =
  '// Generated from apps/mobile/src/copy/native.json by apps/mobile/scripts/generate-native-copy.mjs.\n' +
  '// Do not edit by hand: change the source and run the script again.';

// A key under one of these is a reason code with a sentence, not a named string.
const REASON_GROUPS = new Set(['refusal', 'blocked', 'caution']);
const GUARDED_PREFIX = 'sheet.guarded.';
const KEY = /^[a-z0-9]+(?:_[a-z0-9]+)*(?:\.[a-z0-9]+(?:_[a-z0-9]+)*)*$/;
const CODE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const PLACEHOLDER = /\{([a-z][A-Za-z0-9]*):([A-Za-z]+)\}/g;
const TYPES = new Set(['Int', 'String']);
const FIELDS = new Set(['text', 'kotlin', 'swift', 'platform']);
const PLATFORMS = new Set(['android', 'ios']);
const KOTLIN_CONSTANT = /^[A-Z][A-Z0-9_]*$/;
const CAMEL = /^[a-z][A-Za-z0-9]*$/;

// Identifiers Swift and Kotlin read as syntax. A key that would produce one needs a name.
const SWIFT_RESERVED = new Set(
  (
    'associatedtype class deinit enum extension fileprivate func import init inout internal let ' +
    'open operator private precedencegroup protocol public rethrows static struct subscript ' +
    'typealias var break case catch continue default defer do else fallthrough for guard if in ' +
    'repeat return throw switch where while as any false is nil super self Self true try throws'
  ).split(' '),
);
const KOTLIN_RESERVED = new Set(
  (
    'as break class continue do else false for fun if in interface is null object package ' +
    'return super this throw true try typealias typeof val var when while'
  ).split(' '),
);

function fail(key, message) {
  throw new Error(`Copy ${key}: ${message}`);
}

function lowerCamel(key) {
  return key
    .split(/[._]/)
    .map((word, index) => (index === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join('');
}

function upperSnake(key) {
  return key.split(/[._]/).join('_').toUpperCase();
}

// Splits the text into literal pieces and typed placeholders, in order.
function parseText(key, text) {
  if (typeof text !== 'string' || text === '') fail(key, 'expected non-empty text');
  const parts = [];
  const params = new Map();
  let last = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    const [whole, name, type] = match;
    if (!TYPES.has(type)) fail(key, `placeholder ${whole} has the unknown type ${type}`);
    if (params.has(name) && params.get(name) !== type) {
      fail(key, `placeholder ${name} is used as both ${params.get(name)} and ${type}`);
    }
    params.set(name, type);
    parts.push({ literal: text.slice(last, match.index) }, { name });
    last = match.index + whole.length;
  }
  parts.push({ literal: text.slice(last) });
  if (parts.some((part) => /[{}]/.test(part.literal ?? ''))) {
    fail(key, 'has a brace that is not a {name:Type} placeholder');
  }
  return { parts, params: [...params].map(([name, type]) => ({ name, type })) };
}

function parseEntry(key, value) {
  if (!KEY.test(key)) fail(key, 'is not a dotted key of lower case words');
  const object = typeof value === 'string' ? { text: value } : value;
  if (typeof object !== 'object' || object === null || Array.isArray(object)) {
    fail(key, 'expected text or an object with text');
  }
  for (const field of Object.keys(object)) {
    if (!FIELDS.has(field)) fail(key, `has the unknown field ${field}`);
  }
  if (object.platform !== undefined && !PLATFORMS.has(object.platform)) {
    fail(key, `platform must be android or ios, got ${JSON.stringify(object.platform)}`);
  }
  const { parts, params } = parseText(key, object.text);
  const isFunction = params.length > 0;

  const kotlin = object.kotlin ?? (isFunction ? lowerCamel(key) : upperSnake(key));
  const swift = object.swift ?? lowerCamel(key);
  const kotlinStyle = isFunction ? CAMEL : KOTLIN_CONSTANT;
  if (!kotlinStyle.test(kotlin)) {
    fail(key, `the Android name ${kotlin} must be ${isFunction ? 'lowerCamel' : 'UPPER_SNAKE'}`);
  }
  if (!CAMEL.test(swift)) fail(key, `the iOS name ${swift} must be lowerCamel`);
  if (object.platform === 'android' && object.swift !== undefined) {
    fail(key, 'has an iOS name but is Android only');
  }
  if (object.platform === 'ios' && object.kotlin !== undefined) {
    fail(key, 'has an Android name but is iOS only');
  }
  if (object.platform !== 'ios' && isFunction && KOTLIN_RESERVED.has(kotlin)) {
    fail(key, `the Android name ${kotlin} is a keyword; give the entry a name`);
  }
  if (object.platform !== 'android' && SWIFT_RESERVED.has(swift)) {
    fail(key, `the iOS name ${swift} is a keyword; give the entry an iOS name`);
  }
  return { key, parts, params, kotlin, swift, platform: object.platform };
}

function parseReason(key, value, code) {
  if (typeof value !== 'string') fail(key, 'a reason takes plain text, with no names or platform');
  if (!CODE.test(code)) fail(key, 'a reason key is one lower case code after its prefix');
  const { params } = parseText(key, value);
  if (params.length > 0) fail(key, 'a reason takes no placeholders');
  return { code, text: value };
}

function checkUnique(entries, platform, field) {
  const seen = new Map();
  for (const entry of entries) {
    if (entry.platform !== undefined && entry.platform !== platform) continue;
    const name = entry[field];
    if (seen.has(name)) fail(entry.key, `${name} is already the name of ${seen.get(name)}`);
    seen.set(name, entry.key);
  }
}

export function parseSource(source) {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    throw new Error('Copy source: expected an object of keys and text');
  }
  const keys = Object.keys(source);
  for (const key of keys) {
    const longer = keys.find((other) => other.startsWith(`${key}.`));
    if (longer !== undefined) fail(key, `is also the start of ${longer}`);
  }

  const entries = [];
  const reasons = [];
  const guarded = [];
  const codes = new Set();
  for (const key of keys) {
    const group = key.split('.')[0];
    const isGuarded = key.startsWith(GUARDED_PREFIX);
    if (!isGuarded && !REASON_GROUPS.has(group)) {
      entries.push(parseEntry(key, source[key]));
      continue;
    }
    const code = key.slice(isGuarded ? GUARDED_PREFIX.length : group.length + 1);
    const reason = parseReason(key, source[key], code);
    if (isGuarded) {
      guarded.push(reason);
    } else {
      if (codes.has(code)) fail(key, `the code ${code} already has text under another level`);
      codes.add(code);
      reasons.push(reason);
    }
  }
  checkUnique(entries, 'android', 'kotlin');
  checkUnique(entries, 'ios', 'swift');
  return { entries, reasons, guarded };
}

function escapeKotlin(text) {
  return text
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('$', '\\$')
    .replaceAll('\n', '\\n');
}

function escapeSwift(text) {
  return text.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n');
}

function kotlinString(parts) {
  const body = parts.map((part) =>
    part.name === undefined ? escapeKotlin(part.literal) : `\${${part.name}}`,
  );
  return `"${body.join('')}"`;
}

function swiftString(parts) {
  const body = parts.map((part) =>
    part.name === undefined ? escapeSwift(part.literal) : `\\(${part.name})`,
  );
  return `"${body.join('')}"`;
}

function group(entry) {
  return entry.key.split('.')[0];
}

// A blank line between groups keeps the generated file readable when a person has to find a name.
function withGroupBreaks(entries, line) {
  const lines = [];
  entries.forEach((entry, index) => {
    if (index > 0 && group(entry) !== group(entries[index - 1])) lines.push('');
    lines.push(...line(entry));
  });
  return lines;
}

export function generateKotlin(source) {
  const { entries, reasons, guarded } = parseSource(source);
  const own = entries.filter((entry) => entry.platform !== 'ios');
  const lines = withGroupBreaks(own, (entry) => {
    if (entry.params.length === 0) {
      return [`  const val ${entry.kotlin} = ${kotlinString(entry.parts)}`];
    }
    const params = entry.params.map(({ name, type }) => `${name}: ${type}`).join(', ');
    return [`  fun ${entry.kotlin}(${params}) = ${kotlinString(entry.parts)}`];
  });
  const map = (name, items) => [
    `  val ${name}: Map<String, String> = mapOf(`,
    ...items.map(({ code, text }) => `    "${code}" to "${escapeKotlin(text)}",`),
    '  )',
  ];
  return [
    'package app.vigil.signer.ui',
    '',
    HEADER,
    "// Text for the native screens. Text for anything a transaction does comes from the core's",
    '// summary; only the stable wording lives here.',
    '',
    'internal object Copy {',
    ...lines,
    '',
    ...map('reasons', reasons),
    '',
    ...map('guardedReasons', guarded),
    '}',
    '',
  ].join('\n');
}

export function generateSwift(source) {
  const { entries, reasons, guarded } = parseSource(source);
  const own = entries.filter((entry) => entry.platform !== 'android');
  const lines = withGroupBreaks(own, (entry) => {
    if (entry.params.length === 0) {
      return [`  static let ${entry.swift} = ${swiftString(entry.parts)}`];
    }
    const params = entry.params.map(({ name, type }) => `_ ${name}: ${type}`).join(', ');
    return [
      `  static func ${entry.swift}(${params}) -> String {`,
      `    ${swiftString(entry.parts)}`,
      '  }',
    ];
  });
  const map = (name, items) => [
    `  static let ${name}: [String: String] = [`,
    ...items.map(({ code, text }) => `    "${code}": "${escapeSwift(text)}",`),
    '  ]',
  ];
  return [
    'import Foundation',
    '',
    HEADER,
    "// Text for the native screens. Text for anything a transaction does comes from the core's",
    '// summary; only the stable wording lives here.',
    '',
    'enum Copy {',
    ...lines,
    '',
    ...map('reasonCopy', reasons),
    '',
    ...map('guardedReasons', guarded),
    '}',
    '',
  ].join('\n');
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
    stderr.write(
      `Unknown arguments: ${args.join(' ')}. Usage: generate-native-copy.mjs [--check]\n`,
    );
    return 1;
  }

  let outputs;
  try {
    const source = JSON.parse(readFileSync(paths.sourcePath, 'utf8'));
    outputs = [
      [paths.kotlinPath, generateKotlin(source)],
      [paths.swiftPath, generateSwift(source)],
    ];
  } catch (error) {
    stderr.write(`Could not generate the copy from ${paths.sourcePath}: ${error.message}\n`);
    return 1;
  }

  if (check) {
    const stale = outputs.filter(([path, output]) => readIfExists(path) !== output);
    for (const [path] of stale) {
      stderr.write(
        `${path} is out of date with ${paths.sourcePath}. ` +
          'Run node apps/mobile/scripts/generate-native-copy.mjs and commit the result.\n',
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
