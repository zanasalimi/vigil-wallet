import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler } from 'react-native';

import { phraseFieldHarness } from '../../test/fakes/phraseField';
import { secretFieldHarness } from '../../test/fakes/secretField';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { OnboardingFlow } from './OnboardingFlow';
import type { BackupOutcome } from './controller';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../modules/signer/phraseField', () => ({
  ...jest.requireActual<typeof import('../../modules/signer/phraseField')>(
    '../../modules/signer/phraseField',
  ),
  VigilPhraseField: jest.requireActual<typeof import('../../test/fakes/phraseField')>(
    '../../test/fakes/phraseField',
  ).FakePhraseField,
}));
jest.mock('../../modules/signer/secretField', () => ({
  VigilSecretField: jest.requireActual<typeof import('../../test/fakes/secretField')>(
    '../../test/fakes/secretField',
  ).FakeSecretField,
}));

async function renderFlow(
  vault: FakeVault,
  options: { entry?: 'welcome' | 'restore'; offline?: boolean } = {},
) {
  const onFinished = jest.fn<undefined, [BackupOutcome]>();
  const openSettings = jest.fn();
  await render(
    <OnboardingFlow
      vault={vault}
      entry={options.entry ?? 'welcome'}
      offline={options.offline ?? false}
      onFinished={onFinished}
      openSettings={openSettings}
      sleep={() => Promise.resolve()}
      nowMs={() => 42}
    />,
  );
  return { onFinished, openSettings };
}

const press = async (id: string) => {
  await fireEvent.press(screen.getByTestId(id));
};

const answer = async (outcome: 'done' | 'weak' | 'mismatch' | 'failed') => {
  await act(() => {
    secretFieldHarness.emit({ outcome });
  });
};

async function throughPassword() {
  await press('create');
  await screen.findByTestId('step-password');
  await answer('done');
}

beforeEach(() => {
  secretFieldHarness.reset();
  phraseFieldHarness.reset();
});

/** Types a strong backup password (the field reports a score), presses Save and lets the field accept it. */
async function saveWithPassword(score: 0 | 1 | 2 | 3 | 4 = 4) {
  await screen.findByTestId('step-file-backup');
  await act(() => {
    secretFieldHarness.state(false, score);
  });
  await press('file-backup-save');
  await act(() => {
    secretFieldHarness.emit({ outcome: 'done' });
  });
}

describe('S10 welcome', () => {
  it('shows the kit copy and two ways in, with no guardian entry', async () => {
    await renderFlow(fakeVault({ exists: false }));
    expect(await screen.findByText(copy.onboarding.welcomeTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.onboarding.create)).toBeOnTheScreen();
    expect(screen.getByText(copy.onboarding.haveWallet)).toBeOnTheScreen();
    expect(screen.getByText(copy.onboarding.welcomeFootnote)).toBeOnTheScreen();
    expect(screen.queryByTestId('use-as-guardian')).toBeNull();
    expect(screen.queryByTestId('restore-as-guardian')).toBeNull();
  });

  it('says creating works offline when there is no connection', async () => {
    await renderFlow(fakeVault({ exists: false }), { offline: true });
    expect(await screen.findByText(copy.onboarding.welcomeOffline)).toBeOnTheScreen();
  });

  it('smiles when the guardian is tapped and settles back', async () => {
    jest.useFakeTimers();
    await renderFlow(fakeVault({ exists: false }));
    const mark = await screen.findByRole('button', { name: copy.guardian.idle });
    await fireEvent.press(mark);
    expect(screen.getByRole('button', { name: copy.guardian.happy })).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1400);
    });
    expect(screen.getByRole('button', { name: copy.guardian.idle })).toBeOnTheScreen();
    jest.useRealTimers();
  });

  it('shows no progress on welcome', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await screen.findByTestId('step-welcome');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});

describe('S11 to S13 import', () => {
  it('goes straight to the phrase page when the phrase row is tapped', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('have-wallet');
    await screen.findByTestId('step-source');
    expect(screen.queryByTestId('source-continue')).toBeNull();
    await press('source-phrase');
    expect(await screen.findByTestId('step-phrase')).toBeOnTheScreen();
  });

  it('keeps Import off until every word is in, then goes on to the password', async () => {
    const vault = fakeVault({ exists: false });
    await renderFlow(vault);
    await press('have-wallet');
    await press('source-phrase');
    expect(screen.getByTestId('phrase-enter')).toBeDisabled();
    await act(() => {
      phraseFieldHarness.state({ count: 11, size: 12, complete: false, height: 430 });
    });
    expect(screen.getByTestId('phrase-enter')).toBeDisabled();
    await act(() => {
      phraseFieldHarness.state({ count: 12, size: 12, complete: true, height: 430 });
    });
    await press('phrase-enter');
    expect(await screen.findByTestId('step-password')).toBeOnTheScreen();
    expect(vault.calls).toContain('importPhrase');
  });

  it('sizes the phrase field from the height native reports, for twelve and twenty-four words', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('have-wallet');
    await press('source-phrase');
    await act(() => {
      phraseFieldHarness.state({ count: 3, size: 12, complete: false, height: 430 });
    });
    expect(screen.getByTestId('phrase-field')).toHaveStyle({ height: 430 });
    await act(() => {
      phraseFieldHarness.state({ count: 13, size: 24, complete: false, height: 520 });
    });
    expect(screen.getByTestId('phrase-field')).toHaveStyle({ height: 520 });
  });

  it('sets the phrase box 18 points below the page sentence', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('have-wallet');
    await press('source-phrase');
    // The step's own 10 point gap plus this margin make the kit's 18.
    expect(screen.getByTestId('phrase-field')).toHaveStyle({ marginTop: 8 });
  });

  it('stays on the phrase step when the phrase is refused', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.importedPhrase = { status: 'invalid' };
    await renderFlow(vault);
    await press('have-wallet');
    await press('source-phrase');
    await act(() => {
      phraseFieldHarness.state({ count: 12, size: 12, complete: true, height: 430 });
    });
    await press('phrase-enter');
    expect(await screen.findByTestId('step-phrase')).toBeOnTheScreen();
  });

  it('restores a backup file and skips the backup choice', async () => {
    const vault = fakeVault({ exists: false });
    const { onFinished } = await renderFlow(vault, { entry: 'restore' });
    await press('source-file');
    await press('file-choose');
    await screen.findByTestId('step-biometrics');
    await press('biometrics-skip');
    await press('open-wallet');
    expect(onFinished).toHaveBeenCalledWith({ phrase: 'none', fileAtMs: 42, restored: true });
  });

  it('shows the failed screen for an unreadable file and returns to the file step', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.restore = { status: 'failed', reason: 'unreadable' } as never;
    await renderFlow(vault, { entry: 'restore' });
    await press('source-file');
    await press('file-choose');
    expect(await screen.findByText(copy.onboarding.failed.unreadable.title)).toBeOnTheScreen();
    await press('failed-action');
    expect(await screen.findByTestId('step-file')).toBeOnTheScreen();
  });
});

describe('S14 to S16 create', () => {
  it('makes the keys and asks for a password with the native field', async () => {
    const vault = fakeVault({ exists: false });
    await renderFlow(vault);
    await press('create');
    expect(await screen.findByTestId('step-password')).toBeOnTheScreen();
    expect(secretFieldHarness.latest()).toMatchObject({ purpose: 'set', repeat: true });
    expect(vault.calls[0]).toBe('generateSeed');
  });

  it('asks for a screen lock first when the phone has none', async () => {
    const vault = fakeVault({
      exists: false,
      capabilities: { screenLock: false, biometrics: 'none', hardware: 'tee' },
    });
    const { openSettings } = await renderFlow(vault);
    await press('create');
    await screen.findByText(copy.lock.noScreenLock.title);
    await press('open-settings');
    expect(openSettings).toHaveBeenCalled();
  });

  it('takes the password and its repeat on one page, then opens the wallet', async () => {
    const vault = fakeVault({ exists: false });
    await renderFlow(vault);
    await throughPassword();
    expect(await screen.findByTestId('step-biometrics')).toBeOnTheScreen();
    expect(vault.calls).toContain('provision');
  });

  it('says a failure to save in words under the field', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('create');
    await screen.findByTestId('step-password');
    await answer('failed');
    expect(await screen.findByText(copy.onboarding.passwordFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('step-password')).toBeOnTheScreen();
  });

  it.each(['weak', 'mismatch'] as const)('leaves a %s pair to the field', async (outcome) => {
    await renderFlow(fakeVault({ exists: false }));
    await press('create');
    await screen.findByTestId('step-password');
    await answer(outcome);
    expect(screen.queryByTestId('password-problem')).not.toBeOnTheScreen();
  });

  it('never hands the password to JavaScript: only the outcome crosses', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('create');
    await screen.findByTestId('step-password');
    const props = Object.keys(secretFieldHarness.latest());
    expect(props.some((key) => /value|text|password|length/i.test(key))).toBe(false);
  });

  it('turns biometrics on and moves to the backup choice', async () => {
    const vault = fakeVault({ exists: false });
    await renderFlow(vault);
    await throughPassword();
    await press('biometrics-on');
    expect(await screen.findByTestId('step-backup')).toBeOnTheScreen();
    expect(vault.calls).toContain('enrolBiometrics');
  });

  it('offers biometrics again after the prompt was closed', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.enrol = 'cancelled';
    await renderFlow(vault);
    await throughPassword();
    await press('biometrics-on');
    vault.results.enrol = 'enrolled';
    await press('biometrics-on');
    expect(await screen.findByTestId('step-backup')).toBeOnTheScreen();
    expect(vault.calls.filter((call) => call === 'enrolBiometrics')).toHaveLength(2);
  });

  it('says a refused biometric offer in words and keeps the skip', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.enrol = 'unavailable';
    await renderFlow(vault);
    await throughPassword();
    await press('biometrics-on');
    expect(
      await screen.findByText(copy.onboarding.biometricsDenied('face', true)),
    ).toBeOnTheScreen();
    await press('biometrics-skip');
    expect(await screen.findByTestId('step-backup')).toBeOnTheScreen();
  });

  it('shows the failed screen when provisioning runs out of memory', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.provision = { status: 'failed', reason: 'memory' };
    await renderFlow(vault);
    await throughPassword();
    expect(await screen.findByText(copy.onboarding.failed.memory.title)).toBeOnTheScreen();
  });
});

describe('S16 biometrics page', () => {
  it('names the sensor and where the key stays, as the design words it', async () => {
    const vault = fakeVault({ exists: false });
    await renderFlow(vault);
    await throughPassword();
    expect(
      await screen.findByText(copy.onboarding.biometricsTitle('face', true)),
    ).toBeOnTheScreen();
    expect(screen.getByText(copy.onboarding.biometricsBody(true))).toBeOnTheScreen();
    expect(copy.onboarding.biometricsBody(false)).toContain('Keystore');
    expect(copy.onboarding.biometricsBody(true)).toContain('Secure Enclave');
    expect(copy.onboarding.biometricsTitle('fingerprint', false)).toBe('Unlock with fingerprint');
  });
});

describe('S18 to S21 backup', () => {
  async function toBackup(vault: FakeVault) {
    await renderFlow(vault);
    await throughPassword();
    await press('biometrics-skip');
    await screen.findByTestId('step-backup');
  }

  it('starts with the recommended phrase card chosen so Continue always has an answer', async () => {
    await toBackup(fakeVault({ exists: false }));
    expect(screen.getByTestId('backup-continue')).toBeEnabled();
    expect(screen.getByTestId('backup-option-phrase')).toBeSelected();
  });

  it('writes the phrase down through the native window and ends on done', async () => {
    const vault = fakeVault({ exists: false });
    await toBackup(vault);
    await press('backup-option-phrase');
    await press('backup-continue');
    expect(await screen.findByTestId('step-done')).toBeOnTheScreen();
    expect(vault.calls.slice(-3)).toEqual(['revealSeed', 'checkSeed', 'discardSeed']);
  });

  it('saves a backup file and ends on done with no reminder', async () => {
    const vault = fakeVault({ exists: false });
    await toBackup(vault);
    await press('backup-option-file');
    await press('backup-continue');
    await saveWithPassword();
    expect(await screen.findByTestId('step-done')).toBeOnTheScreen();
    expect(screen.queryByTestId('done-reminder')).toBeNull();
    expect(vault.calls).toContain('exportBackup');
  });

  it('asks before skipping the backup and keeps the wallet either way', async () => {
    const { onFinished } = await (async () => {
      const vault = fakeVault({ exists: false });
      const result = await renderFlow(vault);
      await throughPassword();
      await press('biometrics-skip');
      await press('backup-later');
      expect(await screen.findByText(copy.onboarding.laterTitle)).toBeOnTheScreen();
      await press('leave-dialog-cancel');
      expect(screen.getByTestId('step-backup')).toBeOnTheScreen();
      await press('backup-later');
      await press('leave-dialog-confirm');
      return result;
    })();
    expect(await screen.findByTestId('step-done')).toBeOnTheScreen();
    expect(screen.getByTestId('done-reminder')).toHaveTextContent(copy.onboarding.doneBackupLater);
    expect(screen.queryByText(/Sepolia/)).toBeNull();
    await press('open-wallet');
    expect(onFinished).toHaveBeenCalledWith({ phrase: 'none', fileAtMs: null, restored: false });
  });

  it('shows a message when the file backup fails and lets the person try again', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.exportBackup = 'failed';
    await toBackup(vault);
    await press('backup-option-file');
    await press('backup-continue');
    await saveWithPassword();
    expect(await screen.findByTestId('file-backup-message')).toBeOnTheScreen();
    expect(screen.getByTestId('file-backup-save')).toBeEnabled();
  });

  it('keeps Save asleep until the password is strong, and asks the field only then', async () => {
    const vault = fakeVault({ exists: false });
    await toBackup(vault);
    await press('backup-option-file');
    await press('backup-continue');
    await screen.findByTestId('step-file-backup');
    expect(screen.getByTestId('file-backup-save')).toBeDisabled();
    expect(secretFieldHarness.latest()).toMatchObject({ purpose: 'backup_file', submitSignal: 0 });
    await act(() => {
      secretFieldHarness.state(false, 2);
    });
    expect(screen.getByTestId('file-backup-save')).toBeDisabled();
    await act(() => {
      secretFieldHarness.state(false, 3);
    });
    await press('file-backup-save');
    expect(secretFieldHarness.latest()).toMatchObject({ submitSignal: 1 });
    expect(vault.calls).not.toContain('sealBackup');
  });
});

describe('S23 leaving, hardware Back', () => {
  let pressBack: (() => boolean | null | undefined) | undefined;
  beforeEach(() => {
    pressBack = undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
      pressBack = () => handler({} as never);
      return { remove: jest.fn() };
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  const backPress = async () => {
    await act(() => {
      pressBack?.();
    });
  };

  it('asks "stop setting up" before the wallet exists', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('create');
    await screen.findByTestId('step-password');
    await press('onboarding-close');
    expect(await screen.findByText(copy.onboarding.leave.stopTitle)).toBeOnTheScreen();
    await press('leave-dialog-confirm');
    expect(await screen.findByTestId('step-welcome')).toBeOnTheScreen();
  });

  it('asks "leave this" once the wallet exists, and warns the backup is lost', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await throughPassword();
    await press('biometrics-skip');
    await press('onboarding-close');
    expect(await screen.findByText(copy.onboarding.leave.title)).toBeOnTheScreen();
    expect(
      screen.getByText(copy.onboarding.leave.body(copy.onboarding.leave.backupLost)),
    ).toBeOnTheScreen();
  });

  it('goes back a step on hardware Back from the source step', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('have-wallet');
    await screen.findByTestId('step-source');
    await backPress();
    expect(await screen.findByTestId('step-welcome')).toBeOnTheScreen();
  });
});
