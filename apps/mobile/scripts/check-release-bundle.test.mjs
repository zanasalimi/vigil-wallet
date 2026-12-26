import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { findDevOnlyText } from './check-release-bundle.mjs';

function bundleWith(files) {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

test('finds the scenario text in any file of the bundle', () => {
  const dir = bundleWith({ 'a/index.hbc': 'x', 'b/c.js': 'say "The kit scenario is on" now' });
  try {
    assert.deepEqual(findDevOnlyText(dir), [join(dir, 'b', 'c.js')]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('passes a bundle without it', () => {
  const dir = bundleWith({ 'index.js': 'nothing here' });
  try {
    assert.deepEqual(findDevOnlyText(dir), []);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
