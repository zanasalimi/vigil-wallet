import { fakeVault } from '../../test/fakes/vault';
import { guardianWordsCalls } from './words';

describe('guardianWordsCalls', () => {
  it('reveals through the signer window and passes its outcome on', async () => {
    const vault = fakeVault({});
    vault.showGuardianWords = () => Promise.resolve('checked');
    await expect(guardianWordsCalls(vault).reveal()).resolves.toBe('checked');
  });

  it('checks by running the same window and never reports it as merely viewed', async () => {
    const vault = fakeVault({});
    vault.showGuardianWords = () => Promise.resolve('done');
    await expect(guardianWordsCalls(vault).check()).resolves.toBe('failed');
    vault.showGuardianWords = () => Promise.resolve('checked');
    await expect(guardianWordsCalls(vault).check()).resolves.toBe('checked');
    vault.showGuardianWords = () => Promise.resolve('cancelled');
    await expect(guardianWordsCalls(vault).check()).resolves.toBe('cancelled');
  });

  it.each([
    ['restored', { status: 'restored' }],
    ['cancelled', { status: 'cancelled' }],
    ['guarding_active', { status: 'failed', reason: 'already_guarding' }],
    ['failed', { status: 'failed', reason: 'internal' }],
  ] as const)('maps a restore of %s', async (outcome, expected) => {
    const vault = fakeVault({});
    vault.restoreGuardianWords = () => Promise.resolve(outcome);
    await expect(guardianWordsCalls(vault).restore()).resolves.toEqual(expected);
  });
});
