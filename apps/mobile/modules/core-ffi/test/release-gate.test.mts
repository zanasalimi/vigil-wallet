import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  DEV_BUILD_MARKER,
  DEV_KID,
  DEV_PUBLIC_KEY,
  artefactProblems,
  configProblems,
} from '../scripts/release-gate.mts';

void test('a release configuration with a development feature is rejected', () => {
  assert.equal(configProblems('c', '- --features\n- signer\n').length, 0);
  assert.equal(configProblems('c', '- --features\n- dev-fixtures\n').length, 1);
});

void test('an artefact carrying the development key bytes or id is rejected', () => {
  assert.equal(artefactProblems('a', Buffer.from('clean')).length, 0);
  assert.equal(artefactProblems('a', Buffer.concat([Buffer.from('x'), DEV_PUBLIC_KEY])).length, 1);
  assert.equal(artefactProblems('a', Buffer.from(`kid ${DEV_KID}`)).length, 1);
});

void test('an artefact carrying the development build marker is rejected', () => {
  assert.equal(artefactProblems('a', Buffer.from(`x${DEV_BUILD_MARKER}y`)).length, 1);
});

void test('the marker the gate looks for is the one the core compiles in', () => {
  const source = readFileSync(
    new URL('../../../../../crates/core-ffi/src/lib.rs', import.meta.url),
    'utf8',
  );
  assert.ok(source.includes(`*b"${DEV_BUILD_MARKER}"`));
});
