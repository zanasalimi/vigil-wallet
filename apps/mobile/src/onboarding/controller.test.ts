import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import {
  createOnboarding,
  makingKeysMinMs,
  type Onboarding,
  type OnboardingState,
} from './controller';

function setup(vault: FakeVault = fakeVault({ exists: false })) {
  const sleeps: number[] = [];
  const onboarding = createOnboarding({
    vault,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    nowMs: () => 1234,
  });
  return { onboarding, vault, sleeps };
}

const state = (onboarding: Onboarding): OnboardingState => onboarding.state.get();

describe('onboarding, create', () => {
  it('starts on welcome, or on the restore choice after "Forgot PIN?"', () => {
    const a = setup().onboarding;
    a.begin('welcome');
    expect(state(a).step).toBe('welcome');
    const b = setup().onboarding;
    b.begin('restore');
    expect(state(b).step).toBe('import-choice');
  });

  it('makes the keys for at least the minimum time, then offers a backup', async () => {
    const { onboarding, vault, sleeps } = setup();
    onboarding.begin('welcome');
    await onboarding.create();
    expect(vault.calls).toEqual(['generateSeed']);
    expect(sleeps).toEqual([makingKeysMinMs]);
    expect(state(onboarding).step).toBe('backup-choice');
  });

  it('makes a wallet install by default', async () => {
    const { onboarding, vault } = setup();
    const provision = jest.spyOn(vault, 'provision');
    await onboarding.create();
    await onboarding.skipBackup();
    expect(provision).toHaveBeenCalledWith(expect.anything(), 'wallet');
  });

  it('makes a guardian install when the guardian entry was chosen, with the same backup step', async () => {
    const { onboarding, vault } = setup();
    const provision = jest.spyOn(vault, 'provision');
    await onboarding.create('guardian');
    expect(state(onboarding).step).toBe('backup-choice');
    await onboarding.skipBackup();
    expect(provision).toHaveBeenCalledWith(expect.anything(), 'guardian');
  });

  it('forgets the guardian choice when the seed is discarded', async () => {
    const { onboarding, vault } = setup();
    const provision = jest.spyOn(vault, 'provision');
    await onboarding.create('guardian');
    await onboarding.discard();
    await onboarding.create();
    await onboarding.skipBackup();
    expect(provision).toHaveBeenCalledWith(expect.anything(), 'wallet');
  });

  it('reports a key creation failure', async () => {
    const vault = fakeVault({ exists: false });
    vault.generateSeed = () => Promise.reject(new Error('no'));
    const { onboarding } = setup(vault);
    await onboarding.create();
    expect(state(onboarding)).toMatchObject({ step: 'failed', failure: 'keys' });
  });

  it('writing the words down sets the PIN, reveals, checks, then drops the seed', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    await onboarding.continueWith('phrase');
    expect(vault.calls).toEqual([
      'generateSeed',
      'provision',
      'revealSeed',
      'checkSeed',
      'discardSeed',
    ]);
    expect(state(onboarding).step).toBe('biometrics');
  });

  it('goes back to the choice when the reveal is closed, keeping the seed for another go', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    vault.results.reveal = 'dismissed';
    await onboarding.continueWith('phrase');
    expect(vault.calls).not.toContain('discardSeed');
    expect(state(onboarding).step).toBe('backup-choice');
    expect(onboarding.provisioned()).toBe(true);

    vault.results.reveal = 'done';
    await onboarding.continueWith('phrase');
    expect(vault.calls.filter((call) => call === 'provision')).toHaveLength(1);
    expect(vault.calls).toContain('discardSeed');
    expect(state(onboarding).step).toBe('biometrics');
  });

  it('shows the words again after a failed check', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    const checks: ('failed' | 'passed')[] = ['failed', 'passed'];
    vault.checkSeed = () => {
      vault.calls.push('checkSeed');
      return Promise.resolve(checks.shift() ?? 'passed');
    };
    await onboarding.continueWith('phrase');
    expect(vault.calls.filter((call) => call === 'revealSeed')).toHaveLength(2);
    expect(vault.calls).toContain('discardSeed');
  });

  it('goes back to the choice when the check is closed', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    vault.results.check = 'dismissed';
    await onboarding.continueWith('phrase');
    expect(state(onboarding).step).toBe('backup-choice');
    expect(vault.calls).not.toContain('discardSeed');
  });

  it('"Do it later" after a closed reveal drops the seed without provisioning again', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    vault.results.reveal = 'dismissed';
    await onboarding.continueWith('phrase');
    await onboarding.skipBackup();
    expect(vault.calls.filter((call) => call === 'provision')).toHaveLength(1);
    expect(vault.calls.at(-1)).toBe('discardSeed');
    expect(onboarding.outcome().phrase).toBe('none');
  });

  it('"Do it later" sets the PIN and drops the seed', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    await onboarding.skipBackup();
    expect(vault.calls).toEqual(['generateSeed', 'provision', 'discardSeed']);
    expect(onboarding.provisioned()).toBe(true);
  });

  it('returns to the choice when the PIN screen is closed', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    vault.results.provision = { status: 'cancelled' };
    await onboarding.skipBackup();
    expect(state(onboarding).step).toBe('backup-choice');
  });

  it.each([
    ['memory', 'memory'],
    ['hardware', 'keys'],
    ['internal', 'keys'],
  ] as const)('maps a %s provisioning failure to %s', async (reason, failure) => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    vault.results.provision = { status: 'failed', reason };
    await onboarding.skipBackup();
    expect(state(onboarding)).toMatchObject({ step: 'failed', failure });
  });

  it('can retry provisioning with the same seed after a failure', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    vault.results.provision = { status: 'failed', reason: 'internal' };
    await onboarding.skipBackup();
    vault.results.provision = { status: 'provisioned', presenceKeys: true };
    await onboarding.retry();
    expect(vault.calls.filter((call) => call === 'provision')).toHaveLength(2);
    expect(vault.calls.filter((call) => call === 'generateSeed')).toHaveLength(1);
  });

  it('discards the seed when the user abandons the new wallet', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    await onboarding.discard();
    expect(vault.calls).toContain('discardSeed');
    expect(state(onboarding).step).toBe('welcome');
  });

  it('notes a missing screen lock before anything else, without blocking', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    vault.results.provision = { status: 'provisioned', presenceKeys: false };
    await onboarding.skipBackup();
    expect(state(onboarding).step).toBe('no-lock');
    onboarding.acknowledgeNoLock();
    expect(state(onboarding).step).toBe('biometrics');
  });

  it('skips the biometric step when none is enrolled', async () => {
    const { onboarding } = setup(
      fakeVault({
        exists: false,
        capabilities: { screenLock: true, biometrics: 'available', hardware: 'tee' },
      }),
    );
    await onboarding.create();
    await onboarding.skipBackup();
    expect(state(onboarding).step).toBe('duress');
  });

  it('turns biometrics on and moves on whatever the result', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    await onboarding.skipBackup();
    vault.results.enrol = 'cancelled';
    await onboarding.turnOnBiometrics();
    expect(vault.calls).toContain('enrolBiometrics');
    expect(state(onboarding).step).toBe('duress');
  });

  it('"Not now" skips biometrics without asking the system', async () => {
    const { onboarding, vault } = setup();
    await onboarding.create();
    await onboarding.skipBackup();
    await onboarding.skipBiometrics();
    expect(vault.calls).not.toContain('enrolBiometrics');
    expect(state(onboarding).step).toBe('duress');
  });
});

describe('onboarding, file backup', () => {
  async function toFileBackup(vault?: FakeVault) {
    const parts = setup(vault);
    await parts.onboarding.create();
    await parts.onboarding.continueWith('file');
    await parts.onboarding.skipBiometrics();
    return parts;
  }

  it('seals and exports after the wallet exists', async () => {
    const { onboarding, vault } = await toFileBackup();
    expect(vault.calls.slice(-2)).toEqual(['sealBackup', 'exportBackup']);
    expect(state(onboarding).step).toBe('duress');
    expect(onboarding.outcome()).toEqual({
      phrase: 'none',
      fileAtMs: 1234,
      duressSet: false,
      restored: false,
    });
  });

  it('shows a failed export with a retry and a skip, and marks nothing', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.exportBackup = 'failed';
    const { onboarding } = await toFileBackup(vault);
    expect(state(onboarding)).toMatchObject({ step: 'failed', failure: 'upload' });
    expect(onboarding.outcome().fileAtMs).toBeNull();
    vault.results.exportBackup = 'exported';
    await onboarding.retry();
    expect(onboarding.outcome().fileAtMs).toBe(1234);
    expect(vault.calls.filter((call) => call === 'sealBackup')).toHaveLength(2);
  });

  it('can skip the backup after a failure and carry on', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.sealBackup = { status: 'failed', reason: 'memory' };
    const { onboarding } = await toFileBackup(vault);
    expect(state(onboarding)).toMatchObject({ step: 'failed', failure: 'memory' });
    onboarding.skipFailure();
    expect(state(onboarding).step).toBe('duress');
  });

  it('returns to the file offer when the password screen is closed', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.sealBackup = { status: 'cancelled' };
    const { onboarding } = await toFileBackup(vault);
    expect(state(onboarding).step).toBe('file-offer');
    expect(onboarding.outcome().fileAtMs).toBeNull();
  });
});

describe('onboarding, import', () => {
  it('picks the words, sets the PIN, then offers a file backup', async () => {
    const { onboarding, vault } = setup();
    onboarding.begin('welcome');
    onboarding.chooseImport();
    expect(state(onboarding).step).toBe('import-choice');
    await onboarding.importPhrase();
    expect(vault.calls).toEqual(['pickSeed', 'provision', 'discardSeed']);
    await onboarding.skipBiometrics();
    expect(state(onboarding).step).toBe('file-offer');
    expect(onboarding.outcome().phrase).toBe('imported');
  });

  it('marks the recovery review due after the words are imported, and not after a new wallet', async () => {
    const imported = setup();
    imported.onboarding.chooseImport();
    await imported.onboarding.importPhrase();
    expect(imported.onboarding.outcome().restored).toBe(true);

    const created = setup();
    created.onboarding.begin('welcome');
    expect(created.onboarding.outcome().restored).toBe(false);
  });

  it('stays on the choice when the picker is closed', async () => {
    const { onboarding, vault } = setup();
    onboarding.chooseImport();
    vault.results.pick = { status: 'cancelled' };
    await onboarding.importPhrase();
    expect(state(onboarding).step).toBe('import-choice');
    expect(vault.calls).toEqual(['pickSeed']);
  });

  it('accepts or skips the file offer', async () => {
    const { onboarding, vault } = setup();
    await onboarding.importPhrase();
    await onboarding.skipBiometrics();
    await onboarding.acceptFileOffer();
    expect(vault.calls.slice(-2)).toEqual(['sealBackup', 'exportBackup']);
    expect(state(onboarding).step).toBe('duress');

    const other = setup();
    await other.onboarding.importPhrase();
    await other.onboarding.skipBiometrics();
    other.onboarding.declineFileOffer();
    expect(state(other.onboarding).step).toBe('duress');
    expect(other.vault.calls).not.toContain('sealBackup');
  });
});

describe('onboarding, a guardian restored from its words or file', () => {
  it('provisions a guardian install from the imported words', async () => {
    const { onboarding, vault } = setup();
    const provision = jest.spyOn(vault, 'provision');
    onboarding.begin('welcome');
    onboarding.chooseImport('guardian');
    expect(state(onboarding).step).toBe('import-choice');
    await onboarding.importPhrase();
    expect(provision).toHaveBeenCalledWith(expect.anything(), 'guardian');
  });

  it('asks the signer to restore a guardian install from the file', async () => {
    const { onboarding, vault } = setup();
    onboarding.chooseImport('guardian');
    await onboarding.restoreFile();
    expect(vault.restoredAs).toEqual(['guardian']);
  });

  it('restores a wallet install unless the guardian entry was chosen', async () => {
    const { onboarding, vault } = setup();
    onboarding.begin('restore');
    await onboarding.restoreFile();
    expect(vault.restoredAs).toEqual(['wallet']);
  });

  it('forgets the guardian choice when the user goes back to the welcome step', async () => {
    const { onboarding, vault } = setup();
    const provision = jest.spyOn(vault, 'provision');
    onboarding.chooseImport('guardian');
    onboarding.begin('welcome');
    onboarding.chooseImport();
    await onboarding.importPhrase();
    expect(provision).toHaveBeenCalledWith(expect.anything(), 'wallet');
  });

  it('keeps the guardian choice when a failed restore is retried', async () => {
    const { onboarding, vault } = setup();
    onboarding.chooseImport('guardian');
    vault.results.restore = { status: 'failed', reason: 'unreadable' };
    await onboarding.restoreFile();
    vault.results.restore = { status: 'restored' };
    await onboarding.retry();
    expect(vault.restoredAs).toEqual(['guardian', 'guardian']);
  });
});

describe('onboarding, restore from a file', () => {
  it('restores, then continues like any new wallet', async () => {
    const { onboarding, vault } = setup();
    onboarding.begin('restore');
    await onboarding.restoreFile();
    expect(vault.calls).toEqual(['restoreBackup']);
    expect(state(onboarding).step).toBe('biometrics');
    await onboarding.skipBiometrics();
    expect(state(onboarding).step).toBe('duress');
    expect(onboarding.outcome()).toEqual({
      phrase: 'none',
      fileAtMs: 1234,
      duressSet: false,
      restored: true,
    });
  });

  it.each([
    ['no_file', 'no-file'],
    ['unreadable', 'unreadable'],
    ['memory', 'memory'],
    ['internal', 'keys'],
  ] as const)('maps %s to %s', async (reason, failure) => {
    const { onboarding, vault } = setup();
    onboarding.begin('restore');
    vault.results.restore = { status: 'failed', reason };
    await onboarding.restoreFile();
    expect(state(onboarding)).toMatchObject({ step: 'failed', failure });
  });

  it('stays on the choice when the picker is closed', async () => {
    const { onboarding, vault } = setup();
    onboarding.begin('restore');
    vault.results.restore = { status: 'cancelled' };
    await onboarding.restoreFile();
    expect(state(onboarding).step).toBe('import-choice');
  });
});

describe('onboarding, second PIN and finish', () => {
  async function toDuress() {
    const parts = setup();
    await parts.onboarding.create();
    await parts.onboarding.skipBackup();
    await parts.onboarding.skipBiometrics();
    return parts;
  }

  it('offers a second PIN that can be skipped', async () => {
    const { onboarding, vault } = await toDuress();
    onboarding.skipDuress();
    expect(state(onboarding).step).toBe('done');
    expect(vault.calls).not.toContain('setSecondPassword');
  });

  it('opens the native entry and moves on once it is set', async () => {
    const { onboarding, vault } = await toDuress();
    await onboarding.setDuress();
    expect(vault.calls).toContain('setSecondPassword');
    expect(state(onboarding).step).toBe('done');
  });

  it('stays on the offer when the entry is closed', async () => {
    const { onboarding, vault } = await toDuress();
    vault.results.duress = 'cancelled';
    await onboarding.setDuress();
    expect(state(onboarding).step).toBe('duress');
  });

  it('shows the same offer on both outcomes of a failure, with a way to skip', async () => {
    const { onboarding, vault } = await toDuress();
    vault.results.duress = 'failed';
    await onboarding.setDuress();
    expect(state(onboarding)).toMatchObject({ step: 'duress', duressFailed: true });
  });

  it('records a checked phrase for the persona', async () => {
    const parts = setup();
    await parts.onboarding.create();
    await parts.onboarding.continueWith('phrase');
    expect(parts.onboarding.outcome()).toEqual({
      phrase: 'checked',
      fileAtMs: null,
      duressSet: false,
      restored: false,
    });
  });

  it('records that a duress PIN was set, so a restore can offer it again', async () => {
    const { onboarding } = await toDuress();
    await onboarding.setDuress();
    expect(onboarding.outcome().duressSet).toBe(true);
  });

  it('does not record a duress PIN that was refused or skipped', async () => {
    const { onboarding, vault } = await toDuress();
    vault.results.duress = 'failed';
    await onboarding.setDuress();
    onboarding.skipDuress();
    expect(onboarding.outcome().duressSet).toBe(false);
  });
});

describe('onboarding, secrets', () => {
  it('only ever passes opaque handles to the native module', async () => {
    const vault = fakeVault({ exists: false });
    const reveal = jest.spyOn(vault, 'revealSeed');
    const check = jest.spyOn(vault, 'checkSeed');
    const provision = jest.spyOn(vault, 'provision');
    const discard = jest.spyOn(vault, 'discardSeed');
    const { onboarding } = setup(vault);
    await onboarding.create();
    await onboarding.continueWith('phrase');
    for (const spy of [reveal, check, discard]) {
      expect(spy.mock.calls).toEqual([['seed-1']]);
    }
    // The install mode is a plain word, not a secret.
    expect(provision.mock.calls).toEqual([['seed-1', 'wallet']]);
    expect(JSON.stringify(onboarding.state.get())).not.toMatch(/seed-1/);
  });
});
