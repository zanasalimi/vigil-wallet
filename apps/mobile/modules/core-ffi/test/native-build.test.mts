import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { nativeBuildArgs, withReleaseKeepRules } from '../scripts/native-build.mts';

const base = ['build', 'android', '--config', 'c.yaml', '--native-bindings'];

void test('a development build stays unoptimised unless release is asked for', () => {
  assert.deepEqual(nativeBuildArgs('android', 'c.yaml', []), base);
  assert.deepEqual(nativeBuildArgs('android', 'c.yaml', ['--release']), [...base, '--release']);
});

void test('a mistyped option stops the build instead of quietly building without release', () => {
  assert.throws(() => nativeBuildArgs('ios', 'c.yaml', ['--relase']), /unknown option: --relase/);
});

void test('the workflows that build the apps ask for release libraries', () => {
  const read = (file: string): string =>
    readFileSync(new URL(`../../../../../.github/${file}`, import.meta.url), 'utf8');
  assert.match(read('workflows/ci.yml'), /bindings:android --release$/m);
  assert.match(read('actions/ios-setup/action.yml'), /bindings:ios --release$/m);
});

void test('a release build keeps what the native bindings read by reflection', () => {
  const generated = '-dontwarn java.awt.*\n-keep class com.sun.jna.* { *; }\n';
  const rules = withReleaseKeepRules(generated, 'vigil_core_ffi');
  assert.ok(rules.startsWith(generated.trimEnd()));
  assert.match(rules, /^-keepattributes RuntimeVisibleAnnotations/m);
  assert.match(rules, /^-keep class \* extends com\.sun\.jna\.\*\* \{ \*; \}$/m);
  assert.match(rules, /^-keep class uniffi\.vigil_core_ffi\.\*\* \{ \*; \}$/m);
  assert.equal(withReleaseKeepRules(rules, 'vigil_core_ffi'), rules);
});
