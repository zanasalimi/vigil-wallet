import { readFileSync } from 'fs';
import { join } from 'path';

import { vaultReadSlots } from './types';

describe('vaultReadSlots', () => {
  it('is the number of vaults native code keeps pins for', () => {
    // The vectors are the file both native platforms run their tests against.
    const vectors = JSON.parse(
      readFileSync(join(__dirname, '../../modules/signer/conformance/record-vectors.json'), 'utf8'),
    ) as { maxVaults: number };
    expect(vaultReadSlots).toBe(vectors.maxVaults);
  });
});
