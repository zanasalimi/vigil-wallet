import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { installVerificationMetadata } from '../app.config';

describe('Gradle dependency verification', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vigil-gradle-'));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('puts the committed checksums where Gradle reads them', () => {
    mkdirSync(join(root, 'gradle'));
    writeFileSync(join(root, 'gradle', 'verification-metadata.xml'), '<verification-metadata/>');
    installVerificationMetadata(root, join(root, 'android'));
    expect(readFileSync(join(root, 'android', 'gradle', 'verification-metadata.xml'), 'utf8')).toBe(
      '<verification-metadata/>',
    );
  });

  it('fails the prebuild when the checksums are missing', () => {
    expect(() => {
      installVerificationMetadata(root, join(root, 'android'));
    }).toThrow();
  });
});
