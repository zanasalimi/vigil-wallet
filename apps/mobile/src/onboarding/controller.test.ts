import type { SecretOutcome } from '../../modules/signer';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import {
  biometricsDoneMs,
  createOnboarding,
  makingDoneMs,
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
const outcome = (value: SecretOutcome['outcome']): SecretOutcome =>
  ({ outcome: value }) as SecretOutcome;

async function toPassword(parts: ReturnType<typeof setup>): Promise<void> {
  parts.onboarding.begin('welcome');
  await parts.onboarding.create();
}

async function toOpenWallet(parts: ReturnType<typeof setup>): Promise<void> {
  await toPassword(parts);
  await parts.onboarding.passwordResult(outcome('done'));
}

describe('onboarding, entry', () => {
  it('starts on welcome, or on the source choice after "Forgot password"', () => {
    const a = setup().onboarding;
    a.begin('welcome');
    expect(state(a).step).toBe('welcome');
    const b = setup().onboarding;
    b.begin('restore');
    expect(state(b).step).toBe('source');
  });
});

describe('onboarding, create', () => {
  it('makes keys for at least the minimum time, shows done, then asks for a password', async () => {
    const { onboarding, vault, sleeps } = setup();
    await toPassword({ onboarding, vault, sleeps });
    expect(vault.calls).toEqual(['generateSeed']);
    expect(sleeps).toEqual([makingKeysMinMs, makingDoneMs]);
    expect(state(onboarding).step).toBe('password');
  });

  it('asks for a screen lock first when the phone has none, then carries on', async () => {
    const vault = fakeVault({
      exists: false,
      capabilities: { screenLock: false, biometrics: 'none', hardware: 'tee' },
    });
    const { onboarding } = setup(vault);
    onboarding.begin('welcome');
    await onboarding.create();
    expect(state(onboarding).step).toBe('no-lock');
    expect(vault.calls).toEqual([]);
    await onboarding.continueAfterLock();
    expect(vault.calls).toEqual([]);
  });

  it('fails with a retry when the keys cannot be made', async () => {
    const { onboarding, vault } = setup();
    jest.spyOn(vault, 'generateSeed').mockRejectedValueOnce(new Error('no'));
    onboarding.begin('welcome');
    await onboarding.create();
    expect(state(onboarding)).toMatchObject({ step: 'failed', failure: 'keys' });
    await onboarding.failureAction();
    expect(state(onboarding).step).toBe('password');
  });

  it('times out of the making screen into the failed screen', () => {
    const { onboarding } = setup();
    onboarding.begin('welcome');
    onboarding.timeOut();
    expect(state(onboarding)).toMatchObject({ step: 'failed', failure: 'keys' });
  });
});

describe('onboarding, password', () => {
  it.each(['weak', 'different_required', 'mismatch'] as const)(
    'leaves a %s pair to the field and stays on the step',
    async (raw) => {
      const parts = setup();
      await toPassword(parts);
      await parts.onboarding.passwordResult(outcome(raw));
      expect(state(parts.onboarding)).toMatchObject({ step: 'password', passwordProblem: null });
    },
  );

  it('says a failure to save and counts it so the line is announced again', async () => {
    const parts = setup();
    await toPassword(parts);
    await parts.onboarding.passwordResult(outcome('failed'));
    await parts.onboarding.passwordResult(outcome('failed'));
    expect(state(parts.onboarding)).toMatchObject({ passwordProblem: 'failed', problemCount: 2 });
    expect(state(parts.onboarding).step).toBe('password');
  });

  it('provisions the wallet once the repeat matches, then offers biometrics', async () => {
    const parts = setup();
    await toOpenWallet(parts);
    expect(parts.vault.calls).toContain('provision');
    expect(parts.onboarding.provisioned()).toBe(true);
    expect(state(parts.onboarding).step).toBe('biometrics');
  });

  it('goes back to the password when provisioning is cancelled', async () => {
    const parts = setup();
    parts.vault.results.provision = { status: 'cancelled' };
    await toOpenWallet(parts);
    expect(state(parts.onboarding).step).toBe('password');
    expect(parts.onboarding.provisioned()).toBe(false);
  });

  it('fails with the memory code and retries provisioning', async () => {
    const parts = setup();
    parts.vault.results.provision = { status: 'failed', reason: 'memory' };
    await toOpenWallet(parts);
    expect(state(parts.onboarding)).toMatchObject({ step: 'failed', failure: 'memory' });
    parts.vault.results.provision = { status: 'provisioned', presenceKeys: true };
    await parts.onboarding.failureAction();
    expect(parts.onboarding.provisioned()).toBe(true);
  });

  it('skips the biometric offer when none are enrolled', async () => {
    const vault = fakeVault({
      exists: false,
      capabilities: { screenLock: true, biometrics: 'none', hardware: 'tee' },
    });
    const parts = setup(vault);
    await toOpenWallet(parts);
    expect(state(parts.onboarding).step).toBe('backup');
  });
});

describe('onboarding, biometrics', () => {
  it('turns on, shows it, then moves to the backup choice', async () => {
    const parts = setup();
    await toOpenWallet(parts);
    await parts.onboarding.turnOnBiometrics();
    expect(parts.sleeps).toContain(biometricsDoneMs);
    expect(state(parts.onboarding).step).toBe('backup');
  });

  it('stays quiet when the prompt is closed, and says so when refused or broken', async () => {
    const parts = setup();
    await toOpenWallet(parts);
    parts.vault.results.enrol = 'cancelled';
    await parts.onboarding.turnOnBiometrics();
    expect(state(parts.onboarding).biometrics).toBe('idle');
    parts.vault.results.enrol = 'unavailable';
    await parts.onboarding.turnOnBiometrics();
    expect(state(parts.onboarding).biometrics).toBe('denied');
    parts.vault.enrolBiometrics = () => Promise.reject(new Error('keystore'));
    await parts.onboarding.turnOnBiometrics();
    expect(state(parts.onboarding).biometrics).toBe('failed');
    expect(state(parts.onboarding).step).toBe('biometrics');
  });

  it('skips to the backup choice', async () => {
    const parts = setup();
    await toOpenWallet(parts);
    parts.onboarding.skipBiometrics();
    expect(state(parts.onboarding).step).toBe('backup');
  });
});

describe('onboarding, backup', () => {
  async function atBackup() {
    const parts = setup();
    await toOpenWallet(parts);
    parts.onboarding.skipBiometrics();
    return parts;
  }

  it('records a checked phrase and ends on done, dropping the seed', async () => {
    const { onboarding, vault } = await atBackup();
    await onboarding.chooseBackup('phrase');
    expect(state(onboarding).step).toBe('done');
    expect(onboarding.outcome()).toEqual({ phrase: 'checked', fileAtMs: null, restored: false });
    expect(vault.calls.at(-1)).toBe('discardSeed');
  });

  it('shows the words again while the check is failed, and returns to the choice when dismissed', async () => {
    const { onboarding, vault } = await atBackup();
    vault.results.reveal = 'dismissed';
    await onboarding.chooseBackup('phrase');
    expect(state(onboarding)).toMatchObject({ step: 'backup', wordsUnchecked: true });
    expect(onboarding.outcome().phrase).toBe('none');
  });

  it('saves a backup file and records when', async () => {
    const { onboarding } = await atBackup();
    await onboarding.chooseBackup('file');
    expect(state(onboarding).step).toBe('file-backup');
    await onboarding.saveBackupFile();
    expect(state(onboarding).step).toBe('done');
    expect(onboarding.outcome().fileAtMs).toBe(1234);
  });

  it.each(['sealBackup', 'exportBackup'] as const)(
    'keeps the screen with an error when %s fails',
    async (which) => {
      const { onboarding, vault } = await atBackup();
      if (which === 'sealBackup')
        vault.results.sealBackup = { status: 'failed', reason: 'unknown' } as never;
      else vault.results.exportBackup = 'failed';
      await onboarding.chooseBackup('file');
      await onboarding.saveBackupFile();
      expect(state(onboarding)).toMatchObject({ step: 'file-backup', fileResult: 'failed' });
    },
  );

  it('asks before leaving the backup for later, then ends with no backup', async () => {
    const { onboarding } = await atBackup();
    onboarding.askLater();
    expect(state(onboarding).leaving).toBe('later');
    onboarding.cancelLeaving();
    expect(state(onboarding).leaving).toBeNull();
    onboarding.askLater();
    await onboarding.confirmLeave();
    expect(state(onboarding).step).toBe('done');
    expect(onboarding.outcome().phrase).toBe('none');
  });
});

describe('onboarding, import', () => {
  it('imports a phrase, asks for a password and skips the backup', async () => {
    const parts = setup();
    parts.onboarding.begin('welcome');
    parts.onboarding.chooseSource('phrase');
    await parts.onboarding.enterPhrase();
    expect(state(parts.onboarding).step).toBe('password');
    await parts.onboarding.passwordResult(outcome('done'));
    parts.onboarding.skipBiometrics();
    expect(state(parts.onboarding).step).toBe('done');
    expect(parts.onboarding.outcome()).toEqual({
      phrase: 'imported',
      fileAtMs: null,
      restored: true,
    });
    expect(parts.vault.calls).toContain('discardSeed');
  });

  it('stays put when the phrase window is cancelled', async () => {
    const parts = setup();
    parts.vault.results.importedPhrase = { status: 'cancelled' };
    parts.onboarding.begin('welcome');
    parts.onboarding.chooseSource('phrase');
    await parts.onboarding.enterPhrase();
    expect(state(parts.onboarding)).toMatchObject({ step: 'phrase', busy: null });
  });

  it('stays put, with the words kept, when the phrase is not valid', async () => {
    const parts = setup();
    parts.vault.results.importedPhrase = { status: 'invalid' };
    parts.onboarding.begin('welcome');
    parts.onboarding.chooseSource('phrase');
    await parts.onboarding.enterPhrase();
    expect(state(parts.onboarding)).toMatchObject({ step: 'phrase', busy: null });
    expect(parts.vault.calls).toContain('importPhrase');
  });

  it('restores a file and goes straight on', async () => {
    const parts = setup();
    parts.onboarding.begin('restore');
    parts.onboarding.chooseSource('file');
    await parts.onboarding.restoreFile();
    expect(parts.vault.calls).toContain('restoreBackup');
    expect(parts.onboarding.outcome()).toEqual({ phrase: 'none', fileAtMs: 1234, restored: true });
    expect(state(parts.onboarding).step).toBe('biometrics');
  });

  it.each([
    ['no_file', 'no-file'],
    ['unreadable', 'unreadable'],
    ['memory', 'memory'],
    ['unknown', 'keys'],
  ] as const)('maps a %s restore to the %s failure', async (reason, failure) => {
    const parts = setup();
    parts.vault.results.restore = { status: 'failed', reason } as never;
    parts.onboarding.begin('restore');
    await parts.onboarding.restoreFile();
    expect(state(parts.onboarding)).toMatchObject({ step: 'failed', failure });
  });

  it('sends a no-file failure back to the file step', async () => {
    const parts = setup();
    parts.vault.results.restore = { status: 'failed', reason: 'no_file' } as never;
    parts.onboarding.begin('restore');
    await parts.onboarding.restoreFile();
    await parts.onboarding.failureAction();
    expect(state(parts.onboarding).step).toBe('file');
  });

  it('stays put when the file window is cancelled', async () => {
    const parts = setup();
    parts.vault.results.restore = { status: 'cancelled' };
    parts.onboarding.begin('restore');
    parts.onboarding.chooseSource('file');
    await parts.onboarding.restoreFile();
    expect(state(parts.onboarding).step).toBe('file');
  });
});

describe('onboarding, leaving', () => {
  it('asks "stop setting up" before the wallet exists and discards on confirm', async () => {
    const parts = setup();
    await toPassword(parts);
    parts.onboarding.requestLeave();
    expect(state(parts.onboarding).leaving).toBe('stop');
    await parts.onboarding.confirmLeave();
    expect(state(parts.onboarding).step).toBe('welcome');
    expect(parts.vault.calls).toContain('discardSeed');
  });

  it('asks "leave this" once the wallet exists and ends on done', async () => {
    const parts = setup();
    await toOpenWallet(parts);
    parts.onboarding.requestLeave();
    expect(state(parts.onboarding).leaving).toBe('leave');
    await parts.onboarding.confirmLeave();
    expect(state(parts.onboarding).step).toBe('done');
  });
});
