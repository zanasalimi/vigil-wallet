import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import process from 'node:process';
import { after, describe, test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { generateKotlin, generateSwift, main } from './generate-native-copy.mjs';

const scriptPath = fileURLToPath(new URL('./generate-native-copy.mjs', import.meta.url));
const sourcePath = fileURLToPath(new URL('../src/copy/native.json', import.meta.url));
const repoSource = JSON.parse(readFileSync(sourcePath, 'utf8'));

const sample = {
  'lock.title': 'Welcome back',
  'lock.locked_out_body': {
    text: 'Try again in {countdown:String}. Nothing is erased.',
    kotlin: 'lockedOutBody',
    swift: 'lockedOutBody',
  },
  'password.tries_left': '{count:Int} tries left before a short wait.',
  'sheet.sign_anyway': { text: 'Sign anyway', kotlin: 'SIGN_ANYWAY', swift: 'signAnyway' },
  'refusal.eth_sign_unsupported': 'Vigil never signs eth_sign.',
  'blocked.fee_absurd': 'The network fee is far higher than it should be.',
  'caution.far_expiry': 'This lasts longer than 30 days.',
  'sheet.guarded.safe_admin_call': 'This changes who controls your vault.',
};

describe('names', () => {
  test('a plain entry is a constant named after its key path', () => {
    const kotlin = generateKotlin(sample);
    assert.match(kotlin, /const val LOCK_TITLE = "Welcome back"\n/);
    assert.match(generateSwift(sample), /static let lockTitle = "Welcome back"\n/);
  });

  test('an entry with placeholders is a typed function', () => {
    const kotlin = generateKotlin(sample);
    assert.match(
      kotlin,
      /fun passwordTriesLeft\(count: Int\) = "\$\{count\} tries left before a short wait\."\n/,
    );
    assert.match(
      kotlin,
      /fun lockedOutBody\(countdown: String\) = "Try again in \$\{countdown\}\. Nothing is erased\."\n/,
    );
    const swift = generateSwift(sample);
    assert.match(
      swift,
      /static func passwordTriesLeft\(_ count: Int\) -> String \{\n {4}"\\\(count\) tries left before a short wait\."\n {2}\}\n/,
    );
  });

  test('explicit names win over the key path', () => {
    assert.match(generateKotlin(sample), /const val SIGN_ANYWAY = "Sign anyway"\n/);
    assert.match(generateSwift(sample), /static let signAnyway = "Sign anyway"\n/);
    assert.doesNotMatch(generateKotlin(sample), /SHEET_SIGN_ANYWAY/);
  });

  test('keeps several placeholders in the order of the text', () => {
    const kotlin = generateKotlin({
      'sheet.permit_title': 'Let {spender:String} spend your {symbol:String}',
    });
    assert.match(kotlin, /fun sheetPermitTitle\(spender: String, symbol: String\) =/);
    assert.match(
      generateSwift({ 'sheet.permit_title': 'Let {spender:String} spend your {symbol:String}' }),
      /static func sheetPermitTitle\(_ spender: String, _ symbol: String\) -> String/,
    );
  });

  test('a platform entry is written for that platform only', () => {
    const source = {
      'pin.entered_format': { text: '%d of %d digits entered', platform: 'android' },
      'pin.entered': { text: '{count:Int} of {total:Int} digits entered', platform: 'ios' },
    };
    assert.match(generateKotlin(source), /PIN_ENTERED_FORMAT = "%d of %d digits entered"/);
    assert.doesNotMatch(generateKotlin(source), /entered\(/);
    assert.match(generateSwift(source), /static func pinEntered\(/);
    assert.doesNotMatch(generateSwift(source), /%d/);
  });

  test('fails on two entries with the same identifier', () => {
    assert.throws(() => generateKotlin({ 'a.b_c': 'One', 'a_b.c': 'Two' }), /A_B_C/);
    const swift = {
      'a.b': { text: 'One', kotlin: 'ONE', swift: 'same' },
      'c.d': { text: 'Two', kotlin: 'TWO', swift: 'same' },
    };
    assert.throws(() => generateSwift(swift), /same/);
  });

  test('fails on a Swift reserved word without an explicit name', () => {
    assert.throws(() => generateSwift({ import: 'Import' }), /import/);
    assert.match(
      generateSwift({ import: { text: 'Import', swift: 'importAction' } }),
      /importAction/,
    );
  });

  test('fails on a name in the wrong style', () => {
    assert.throws(() => generateKotlin({ 'a.b': { text: 'x', kotlin: 'lower' } }), /a\.b/);
    assert.throws(() => generateSwift({ 'a.b': { text: 'x', swift: 'Upper' } }), /a\.b/);
  });

  test('fails on an explicit name for the other platform only', () => {
    assert.throws(
      () => generateKotlin({ 'a.b': { text: 'x', platform: 'android', swift: 'ab' } }),
      /a\.b/,
    );
  });
});

describe('text', () => {
  test('inserts placeholders literally and escapes what the languages would read', () => {
    const source = {
      'a.b': { text: 'Pay $5 "now" \\ {name:String}%d', kotlin: 'aB', swift: 'aB' },
    };
    assert.match(
      generateKotlin(source),
      /fun aB\(name: String\) = "Pay \\\$5 \\"now\\" \\\\ \$\{name\}%d"\n/,
    );
    assert.match(generateSwift(source), /"Pay \$5 \\"now\\" \\\\ \\\(name\)%d"\n/);
  });

  test('keeps non-ASCII text as it is', () => {
    assert.match(
      generateKotlin({ 'words.hidden': 'Hidden · screenshots blocked' }),
      /Hidden · screenshots/,
    );
  });

  test('fails on an unknown placeholder type', () => {
    assert.throws(() => generateKotlin({ 'a.b': 'x {n:Float}' }), /a\.b/);
  });

  test('fails on a placeholder without a type and on a stray brace', () => {
    assert.throws(() => generateKotlin({ 'a.b': 'x {n}' }), /a\.b/);
    assert.throws(() => generateKotlin({ 'a.b': 'x } y' }), /a\.b/);
  });

  test('fails when one name has two types', () => {
    assert.throws(() => generateKotlin({ 'a.b': '{n:Int} and {n:String}' }), /a\.b/);
  });

  test('fails on empty text, a bad key and an unknown field', () => {
    assert.throws(() => generateKotlin({ 'a.b': '' }), /a\.b/);
    assert.throws(() => generateKotlin({ 'A.b': 'x' }), /A\.b/);
    assert.throws(() => generateKotlin({ 'a.b': { text: 'x', colour: 'red' } }), /colour/);
    assert.throws(() => generateKotlin({ 'a.b': 7 }), /a\.b/);
  });

  test('fails on a key that is also the start of another key', () => {
    assert.throws(() => generateKotlin({ 'a.b': 'x', 'a.b.c': 'y' }), /a\.b/);
  });
});

describe('reason maps', () => {
  test('writes one line per code in the shape the checks read', () => {
    const kotlin = generateKotlin(sample);
    assert.match(kotlin, /val reasons: Map<String, String> = mapOf\(\n/);
    assert.match(kotlin, /^ {4}"eth_sign_unsupported" to "Vigil never signs eth_sign\.",$/m);
    assert.match(
      kotlin,
      /^ {4}"fee_absurd" to "The network fee is far higher than it should be\.",$/m,
    );
    assert.match(kotlin, /^ {4}"far_expiry" to /m);
    const swift = generateSwift(sample);
    assert.match(swift, /static let reasonCopy: \[String: String\] = \[\n/);
    assert.match(swift, /^ {4}"eth_sign_unsupported": "Vigil never signs eth_sign\.",$/m);
  });

  test('keeps the guarded reasons apart from the others', () => {
    const kotlin = generateKotlin(sample);
    const guarded = kotlin.slice(kotlin.indexOf('val guardedReasons'));
    assert.match(guarded, /"safe_admin_call" to "This changes who controls your vault\."/);
    assert.doesNotMatch(kotlin.slice(0, kotlin.indexOf('val guardedReasons')), /safe_admin_call/);
    assert.match(generateSwift(sample), /static let guardedReasons: \[String: String\] = \[\n/);
  });

  test('a reason group takes no names, placeholders or platform', () => {
    assert.throws(
      () => generateKotlin({ 'blocked.fee_absurd': { text: 'x', kotlin: 'FEE' } }),
      /blocked\.fee_absurd/,
    );
    assert.throws(
      () => generateKotlin({ 'blocked.fee_absurd': 'x {n:Int}' }),
      /blocked\.fee_absurd/,
    );
    assert.throws(
      () => generateKotlin({ 'blocked.fee_absurd': { text: 'x', platform: 'ios' } }),
      /blocked\.fee_absurd/,
    );
  });

  test('a code appears in one level only', () => {
    assert.throws(
      () => generateKotlin({ 'blocked.fee_absurd': 'x', 'caution.fee_absurd': 'y' }),
      /fee_absurd/,
    );
  });

  test('a reason key is exactly one code', () => {
    assert.throws(() => generateKotlin({ 'blocked.fee.absurd': 'x' }), /blocked\.fee\.absurd/);
  });
});

describe('the repository source', () => {
  test('has text under every security prefix', () => {
    for (const prefix of ['sheet.', 'blocked.', 'refusal.', 'device.', 'words.', 'duress.']) {
      assert.ok(
        Object.keys(repoSource).some((key) => key.startsWith(prefix)),
        prefix,
      );
    }
  });

  test('generates for both platforms', () => {
    assert.match(generateKotlin(repoSource), /internal object Copy \{/);
    assert.match(generateSwift(repoSource), /enum Copy \{/);
  });

  test('says the same thing on both platforms', () => {
    const texts = (source, pattern) =>
      [...source.matchAll(pattern)].map((match) => `${match[1]}=${match[2]}`).sort();
    assert.deepEqual(
      texts(generateKotlin(repoSource), /^ {4}"([a-z0-9_]+)" to "(.*)",$/gm),
      texts(generateSwift(repoSource), /^ {4}"([a-z0-9_]+)": "(.*)",$/gm),
    );
  });
});

describe('output', () => {
  test('starts with a header that points at the source and the script', () => {
    for (const source of [generateKotlin(sample), generateSwift(sample)]) {
      assert.match(
        source,
        /Generated from apps\/mobile\/src\/copy\/native\.json by apps\/mobile\/scripts\/generate-native-copy\.mjs\./,
      );
    }
  });

  test('is identical on repeated runs', () => {
    assert.equal(generateKotlin({ ...sample }), generateKotlin(sample));
    assert.equal(generateSwift({ ...sample }), generateSwift(sample));
  });
});

describe('check mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vigil-copy-'));
  const paths = {
    sourcePath: join(dir, 'native.json'),
    kotlinPath: join(dir, 'android', 'Copy.kt'),
    swiftPath: join(dir, 'ios', 'Copy.swift'),
  };
  writeFileSync(paths.sourcePath, JSON.stringify(sample));
  const silent = { write: () => true };

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('fails when a generated file is missing', () => {
    assert.equal(main(['--check'], paths, silent), 1);
  });

  test('passes right after generating', () => {
    assert.equal(main([], paths, silent), 0);
    assert.equal(main(['--check'], paths, silent), 0);
    assert.equal(readFileSync(paths.kotlinPath, 'utf8'), generateKotlin(sample));
  });

  for (const target of [paths.kotlinPath, paths.swiftPath]) {
    test(`fails when ${basename(target)} is stale`, () => {
      assert.equal(main([], paths, silent), 0);
      writeFileSync(target, `${readFileSync(target, 'utf8')}// edited by hand\n`);
      const messages = [];
      assert.equal(main(['--check'], paths, { write: (text) => messages.push(text) }), 1);
      assert.match(messages.join(''), new RegExp(basename(target).replace('.', '\\.')));
    });
  }

  test('does not write in check mode', () => {
    writeFileSync(paths.kotlinPath, 'stale');
    main(['--check'], paths, silent);
    assert.equal(readFileSync(paths.kotlinPath, 'utf8'), 'stale');
  });

  test('reports a source that does not parse', () => {
    writeFileSync(paths.sourcePath, '{ nope');
    assert.equal(main(['--check'], paths, silent), 1);
    writeFileSync(paths.sourcePath, JSON.stringify(sample));
  });

  test('rejects unknown arguments', () => {
    assert.equal(main(['--chek'], paths, silent), 1);
  });

  test('the committed files match the source', () => {
    const result = spawnSync(process.execPath, [scriptPath, '--check'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  });
});
