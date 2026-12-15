import { fakeVault } from '../../test/fakes/vault';
import { guardianWordsCalls } from './words';

describe('guardianWordsCalls', () => {
  it('reveals through the signer window and passes its outcome on', async () => {
    const vault = fakeVault({});
    vault.showGuardianWords = () => Promise.resolve('checked');
    await expect(guardianWordsCalls(vault).reveal()).resolves.toBe('checked');
  });

  it('checks in the check-only window and never opens the showing window', async () => {
    const vault = fakeVault({});
    const calls = guardianWordsCalls(vault);
    await expect(calls.check()).resolves.toBe('checked');
    vault.results.checkGuardian = 'cancelled';
    await expect(calls.check()).resolves.toBe('cancelled');
    vault.results.checkGuardian = 'failed';
    await expect(calls.check()).resolves.toBe('failed');
    expect(vault.calls).not.toContain('showGuardianWords');
  });

  it('reveals in the showing window and never opens the check-only one', async () => {
    const vault = fakeVault({});
    await guardianWordsCalls(vault).reveal();
    expect(vault.calls).toEqual(['showGuardianWords']);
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
