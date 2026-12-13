import type { Address, Hex } from 'viem';

import type { PairRecoverResult, RecoveredGuardianVault } from '../../modules/signer';
import type { VaultVerification } from '../wallet/native';
import { vaultReadSlots } from '../vaults/types';
import { restoreGuardianVault, type GuardianRestoreDeps } from './restore';

const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const main: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const safe: Address = '0x1111111111111111111111111111111111111111';
const delay: Address = '0x2222222222222222222222222222222222222222';
const canceller: Address = '0x3333333333333333333333333333333333333333';
const candidate = { chainId: 84532, safe } as const;
const evidence: readonly Hex[] = ['0x01', '0x02'];

const verified: VaultVerification = {
  kind: 'verified',
  safe,
  delay,
  canceller,
  owner: main,
  guardian: own,
  cooldownSecs: 86_400,
  evidence,
};

function make(options: {
  verify?: (safeOf: Address) => VaultVerification;
  pin?: PairRecoverResult;
}) {
  const checked: { safe: Address; account: Address; role: string }[] = [];
  const pinned: { chainId: string; vault: RecoveredGuardianVault; snapshot: string[] }[] = [];
  const deps: GuardianRestoreDeps = {
    chainId: 84532,
    shuffle: (items) => [...items].reverse(),
    verify: (entry, account, role) => {
      checked.push({ safe: entry.safe, account, role });
      const answer = options.verify?.(entry.safe) ?? { kind: 'not-a-vault' };
      return Promise.resolve(answer);
    },
    pairRecoverGuardian: (chainId, vault, snapshot) => {
      pinned.push({ chainId, vault, snapshot });
      return Promise.resolve(options.pin ?? { status: 'declined' });
    },
  };
  return { deps, checked, pinned };
}

const found = (entry: Address): VaultVerification =>
  entry.toLowerCase() === safe.toLowerCase() ? verified : { kind: 'not-a-vault' };

describe('restoring a guardian phone', () => {
  it('checks the scanned vault with this account as the guardian and hands the reads to the signer', async () => {
    const t = make({
      verify: found,
      pin: {
        status: 'pinned',
        vault: { chainId: '84532', safe, delay, canceller, guardian: own, owner: main },
      },
    });
    expect(await restoreGuardianVault(t.deps, candidate, own)).toBe('pinned');
    expect(t.pinned).toEqual([
      {
        chainId: '84532',
        vault: { safe, delay, canceller, owner: main, cooldownSecs: 86_400 },
        snapshot: ['0x01', '0x02'],
      },
    ]);
    expect(t.checked.every((entry) => entry.role === 'guardian' && entry.account === own)).toBe(
      true,
    );
  });

  it('reads as many addresses as any persona does, so the traffic does not say whether a vault was found', async () => {
    const real = make({ verify: found });
    await restoreGuardianVault(real.deps, candidate, own);
    const none = make({});
    await restoreGuardianVault(none.deps, candidate, own);
    expect(real.checked).toHaveLength(vaultReadSlots);
    expect(none.checked).toHaveLength(vaultReadSlots);
  });

  it('is told nothing about a vault that is not one of this phone', async () => {
    const t = make({});
    expect(await restoreGuardianVault(t.deps, candidate, own)).toBe('not-a-vault');
    expect(t.pinned).toEqual([]);
  });

  it('says it could not check when the chain cannot be read, and pins nothing', async () => {
    const t = make({ verify: () => ({ kind: 'unreadable' }) });
    expect(await restoreGuardianVault(t.deps, candidate, own)).toBe('unreadable');
    expect(t.pinned).toEqual([]);
  });

  it('reports a vault the user did not vouch for as declined', async () => {
    const t = make({ verify: found, pin: { status: 'declined' } });
    expect(await restoreGuardianVault(t.deps, candidate, own)).toBe('declined');
  });

  it('reports a full list and any other refusal of the signer', async () => {
    const full = make({ verify: found, pin: { status: 'failed', reason: 'vaults_full' } });
    expect(await restoreGuardianVault(full.deps, candidate, own)).toBe('full');
    const refused = make({ verify: found, pin: { status: 'failed', reason: 'plan_mismatch' } });
    expect(await restoreGuardianVault(refused.deps, candidate, own)).toBe('refused');
  });

  it('never lets a pad vault be pinned', async () => {
    const t = make({ verify: () => verified });
    await restoreGuardianVault(t.deps, candidate, own);
    expect(t.pinned).toHaveLength(1);
    expect(t.pinned[0]?.vault.safe).toBe(safe);
  });
});
