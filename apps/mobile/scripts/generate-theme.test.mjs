import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import process from 'node:process';
import { after, describe, test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { generate, generateKotlin, generateSwift, main } from './generate-theme.mjs';

const scriptPath = fileURLToPath(new URL('./generate-theme.mjs', import.meta.url));
const repoTokensPath = fileURLToPath(
  new URL('../../../design-system/tokens.json', import.meta.url),
);
const clone = (value) => JSON.parse(JSON.stringify(value));
const repoTokens = JSON.parse(readFileSync(repoTokensPath, 'utf8'));

const sampleTypography = {
  font: {
    family: { $type: 'fontFamily', sans: { $value: ['Geist', 'system-ui', 'sans-serif'] } },
    weight: { $type: 'fontWeight', semibold: { $value: 600 } },
  },
  typography: {
    $type: 'typography',
    title: {
      $value: {
        fontFamily: '{font.family.sans}',
        fontSize: '18px',
        lineHeight: 1.3,
        fontWeight: '{font.weight.semibold}',
        letterSpacing: '-0.035em',
      },
    },
  },
};

describe('alias resolution', () => {
  test('resolves chained aliases to the final value', () => {
    const output = generate({
      color: {
        $type: 'color',
        white: { $value: '#FFFFFF' },
        ink: { $value: '{color.white}' },
        text: { $value: '{color.ink}' },
      },
    });
    assert.match(output, /text: '#FFFFFF',/);
    assert.doesNotMatch(output, /\{color\./);
  });

  test('keeps 8-digit hex with alpha', () => {
    const output = generate({
      color: { $type: 'color', tint: { $value: '#34D35A24' }, bg: { $value: '{color.tint}' } },
    });
    assert.match(output, /bg: '#34D35A24',/);
  });

  test('fails on an alias that points nowhere', () => {
    assert.throws(
      () => generate({ color: { $type: 'color', text: { $value: '{color.missing}' } } }),
      /color\.text.*color\.missing/,
    );
  });

  test('fails on an alias that points at a group', () => {
    assert.throws(
      () =>
        generate({
          color: {
            $type: 'color',
            gray: { 50: { $value: '#0E0E0E' } },
            text: { $value: '{color.gray}' },
          },
        }),
      /color\.gray/,
    );
  });

  test('fails on an unresolved alias nested in a typography value', () => {
    const tokens = clone(sampleTypography);
    tokens.typography.title.$value.fontWeight = '{font.weight.bold}';
    assert.throws(() => generate(tokens), /typography\.title.*font\.weight\.bold/);
  });
});

describe('cycle detection', () => {
  test('fails on a direct cycle', () => {
    assert.throws(
      () =>
        generate({
          color: { $type: 'color', a: { $value: '{color.b}' }, b: { $value: '{color.a}' } },
        }),
      /cycle/i,
    );
  });

  test('fails on a self reference', () => {
    assert.throws(
      () => generate({ space: { $type: 'dimension', a: { $value: '{space.a}' } } }),
      /cycle/i,
    );
  });
});

describe('value conversion', () => {
  test('fails on an unknown $type', () => {
    assert.throws(() => generate({ shadow: { $type: 'shadow', sm: { $value: {} } } }), /shadow/);
  });

  test('fails on a token with no $type', () => {
    assert.throws(() => generate({ misc: { a: { $value: 1 } } }), /misc\.a/);
  });

  test('fails on a dimension that is not in px', () => {
    assert.throws(
      () => generate({ space: { $type: 'dimension', a: { $value: '1rem' } } }),
      /space\.a/,
    );
  });

  test('fails on a malformed colour', () => {
    assert.throws(() => generate({ color: { $type: 'color', a: { $value: 'red' } } }), /color\.a/);
  });

  test('converts px, durations, springs and cubic bezier', () => {
    const output = generate({
      space: { $type: 'dimension', 0.5: { $value: '2px' }, gutter: { $value: '{space.0.5}' } },
      motion: {
        spring: {
          snappy: {
            $type: 'number',
            stiffness: { $value: 520 },
            damping: { $value: 36 },
            mass: { $value: 1 },
          },
        },
        duration: { $type: 'duration', fade: { $value: '160ms' }, slow: { $value: '1.2s' } },
        easing: { $type: 'cubicBezier', out: { $value: [0.22, 1, 0.36, 1] } },
      },
    });
    assert.match(output, /'0\.5': 2,/);
    assert.match(output, /gutter: 2,/);
    assert.match(output, /damping: 36,\n\s+mass: 1,\n\s+stiffness: 520,/);
    assert.match(output, /fade: 160,/);
    assert.match(output, /slow: 1200,/);
    assert.match(output, /out: \[0\.22, 1, 0\.36, 1\],/);
  });

  test('converts typography to a React Native text style', () => {
    const output = generate(sampleTypography);
    assert.match(
      output,
      /title: \{\n\s+fontFamily: 'Geist',\n\s+fontSize: 18,\n\s+fontWeight: '600',\n\s+letterSpacing: -0\.63,\n\s+lineHeight: 23,\n\s+\},/,
    );
  });

  test('writes zero letter spacing as 0, not -0', () => {
    const tokens = clone(sampleTypography);
    tokens.typography.title.$value.letterSpacing = '-0em';
    assert.match(generate(tokens), /letterSpacing: 0,/);
  });

  test('drops descriptions and the root description', () => {
    const output = generate(repoTokens);
    assert.doesNotMatch(output, /\$description|\$type|\$value/);
  });
});

describe('determinism', () => {
  test('two runs on the repository tokens are identical', () => {
    assert.equal(generate(repoTokens), generate(clone(repoTokens)));
  });

  test('output does not depend on key order in the source', () => {
    const forward = { space: { $type: 'dimension', a: { $value: '1px' }, b: { $value: '2px' } } };
    const reverse = { space: { b: { $value: '2px' }, a: { $value: '1px' }, $type: 'dimension' } };
    assert.equal(generate(forward), generate(reverse));
  });

  test('numeric keys sort by value before named keys', () => {
    const output = generate({
      space: {
        $type: 'dimension',
        gutter: { $value: '16px' },
        10: { $value: '40px' },
        2: { $value: '8px' },
        0.5: { $value: '2px' },
      },
    });
    const keys = [...output.matchAll(/^ {4}'?([\w.-]+)'?: /gm)].map((match) => match[1]);
    assert.deepEqual(keys, ['0.5', '2', '10', 'gutter']);
  });
});

describe('check mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vigil-theme-'));
  const tokensPath = join(dir, 'tokens.json');
  const paths = {
    tokensPath,
    outPath: join(dir, 'tokens.generated.ts'),
    kotlinPath: join(dir, 'android', 'Tokens.kt'),
    swiftPath: join(dir, 'ios', 'Tokens.swift'),
  };
  const targets = [paths.outPath, paths.kotlinPath, paths.swiftPath];
  writeFileSync(tokensPath, JSON.stringify(repoTokens));
  const silent = { write: () => true };

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('fails when a generated file is missing', () => {
    assert.equal(main(['--check'], paths, silent), 1);
  });

  test('passes right after generating, and writes all three files', () => {
    assert.equal(main([], paths, silent), 0);
    assert.equal(main(['--check'], paths, silent), 0);
    assert.equal(readFileSync(paths.kotlinPath, 'utf8'), generateKotlin(repoTokens));
    assert.equal(readFileSync(paths.swiftPath, 'utf8'), generateSwift(repoTokens));
  });

  for (const target of targets) {
    test(`fails when ${basename(target)} is stale`, () => {
      assert.equal(main([], paths, silent), 0);
      writeFileSync(target, `${readFileSync(target, 'utf8')}// edited by hand\n`);
      const messages = [];
      assert.equal(main(['--check'], paths, { write: (text) => messages.push(text) }), 1);
      assert.match(messages.join(''), new RegExp(basename(target).replace('.', '\\.')));
    });
  }

  test('does not write any file in check mode', () => {
    for (const target of targets) writeFileSync(target, 'stale');
    main(['--check'], paths, silent);
    for (const target of targets) assert.equal(readFileSync(target, 'utf8'), 'stale');
  });

  test('rejects unknown arguments', () => {
    assert.equal(main(['--chek'], paths, silent), 1);
  });

  test('the committed files match design-system/tokens.json', () => {
    const result = spawnSync(process.execPath, [scriptPath, '--check'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  });
});
