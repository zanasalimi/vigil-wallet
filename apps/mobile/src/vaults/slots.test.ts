import type { WatchedVault } from '../alerts/types';
import { recordFor, storedOrRecordFor } from './slots';
import type { VaultRecord } from './types';

const vault: WatchedVault = {
  chainId: 84532,
  safe: '0xB82DB7aCeF061570051FAc67F2AB960C583A2424',
  delay: '0x0577dED32515bF83A8F533AEA0a78d90B579c8A8',
};

describe('storedOrRecordFor', () => {
  it('reads a vault this phone keeps from its own record, so the log scan starts where it began', () => {
    const stored: VaultRecord = { ...recordFor(vault), createdBlock: 70_035_489n };
    const lower = { ...vault, safe: vault.safe.toLowerCase() as WatchedVault['safe'] };
    expect(storedOrRecordFor([stored], lower)).toBe(stored);
  });

  it('builds a bare record for a vault this phone keeps nothing about', () => {
    expect(storedOrRecordFor([], vault)).toEqual(recordFor(vault));
    const elsewhere = { ...recordFor(vault), config: { ...recordFor(vault).config, chainId: 1 } };
    expect(storedOrRecordFor([elsewhere], vault)).toEqual(recordFor(vault));
  });
});
