import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler } from 'react-native';

import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { OnboardingFlow } from './OnboardingFlow';
import type { BackupOutcome } from './controller';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

async function renderFlow(vault: FakeVault, entry: 'welcome' | 'restore' = 'welcome') {
  const onFinished = jest.fn<undefined, [BackupOutcome]>();
  const openSettings = jest.fn();
  await render(
    <OnboardingFlow
      vault={vault}
      entry={entry}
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

describe('OnboardingFlow', () => {
  it('shows the welcome copy and the two ways in', async () => {
    await renderFlow(fakeVault({ exists: false }));
    expect(await screen.findByText(copy.onboarding.welcomeTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.onboarding.create)).toBeOnTheScreen();
    expect(screen.getByText(copy.onboarding.haveWallet)).toBeOnTheScreen();
    expect(screen.getByText(copy.onboarding.welcomeFootnote)).toBeOnTheScreen();
  });

  it('offers to use the phone as a guardian and says it will hold no wallet', async () => {
    await renderFlow(fakeVault({ exists: false }));
    const entry = await screen.findByTestId('use-as-guardian');
    expect(screen.getByText(copy.guardianMode.welcomeEntry)).toBeOnTheScreen();
    expect(entry).toHaveProp('accessibilityHint', copy.guardianMode.welcomeNote);
  });

  it('offers to restore a guardian phone and goes to the words or file choice for it', async () => {
    const vault = fakeVault({ exists: false });
    await renderFlow(vault);
    await fireEvent.press(await screen.findByTestId('restore-as-guardian'));
    expect(await screen.findByTestId('step-import')).toBeOnTheScreen();
  });

  it('puts the guardian above the headline and smiles when tapped', async () => {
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

  it('shows no progress on the welcome step and fills the bar as setup moves on', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await screen.findByTestId('step-welcome');
    expect(screen.queryByRole('progressbar')).toBeNull();
    await press('create');
    await screen.findByTestId('step-backup');
    expect(
      screen.getByRole('progressbar', { name: copy.onboarding.progress(2, 3) }),
    ).toBeOnTheScreen();
  });

  it('ends on a smiling guardian and the testnet note', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('create');
    await press('backup-later');
    await press('biometrics-skip');
    await press('duress-skip');
    expect(await screen.findByText(copy.onboarding.doneTitle)).toBeOnTheScreen();
    expect(screen.getByLabelText(copy.guardian.ok)).toBeOnTheScreen();
    expect(screen.getByText(copy.onboarding.doneNetwork)).toBeOnTheScreen();
  });

  it('creates a wallet with a written-down phrase and hands the outcome over', async () => {
    const vault = fakeVault({ exists: false });
    const { onFinished } = await renderFlow(vault);
    await press('create');
    expect(await screen.findByTestId('step-backup')).toBeOnTheScreen();
    await press('backup-option-manual');
    await press('backup-continue');
    await screen.findByTestId('step-biometrics');
    await press('biometrics-on');
    await screen.findByTestId('step-duress');
    await press('duress-skip');
    await press('open-wallet');
    expect(onFinished).toHaveBeenCalledWith({
      phrase: 'checked',
      fileAtMs: null,
      duressSet: false,
      restored: false,
    });
    expect(vault.calls).toEqual([
      'generateSeed',
      'provision',
      'revealSeed',
      'checkSeed',
      'discardSeed',
      'enrolBiometrics',
    ]);
  });

  it('keeps Continue disabled until a backup card is chosen', async () => {
    await renderFlow(fakeVault({ exists: false }));
    await press('create');
    await screen.findByTestId('step-backup');
    expect(screen.getByTestId('backup-continue')).toBeDisabled();
    await press('backup-option-cloud');
    expect(screen.getByTestId('backup-continue')).toBeEnabled();
  });

  it('saves a backup file after the wallet exists', async () => {
    const vault = fakeVault({ exists: false });
    const { onFinished } = await renderFlow(vault);
    await press('create');
    await press('backup-option-cloud');
    await press('backup-continue');
    await screen.findByTestId('step-biometrics');
    await press('biometrics-skip');
    await press('duress-skip');
    await press('open-wallet');
    expect(onFinished).toHaveBeenCalledWith({
      phrase: 'none',
      fileAtMs: 42,
      duressSet: false,
      restored: false,
    });
    expect(vault.calls.slice(-2)).toEqual(['sealBackup', 'exportBackup']);
  });

  it('lets the user do the backup later', async () => {
    const vault = fakeVault({ exists: false });
    const { onFinished } = await renderFlow(vault);
    await press('create');
    await press('backup-later');
    await press('biometrics-skip');
    await press('duress-skip');
    await press('open-wallet');
    expect(onFinished).toHaveBeenCalledWith({
      phrase: 'none',
      fileAtMs: null,
      duressSet: false,
      restored: false,
    });
  });

  it('says so when the phone has no screen lock, and carries on', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.provision = { status: 'provisioned', presenceKeys: false };
    const { openSettings } = await renderFlow(vault);
    await press('create');
    await press('backup-later');
    expect(await screen.findByText(copy.onboarding.noLockTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(copy.onboarding.openSettings));
    expect(openSettings).toHaveBeenCalledTimes(1);
    await press('no-lock-continue');
    expect(await screen.findByTestId('step-biometrics')).toBeOnTheScreen();
  });

  it('skips biometrics when none are enrolled', async () => {
    const vault = fakeVault({
      exists: false,
      capabilities: { screenLock: true, biometrics: 'none', hardware: 'tee' },
    });
    await renderFlow(vault);
    await press('create');
    await press('backup-later');
    expect(await screen.findByTestId('step-duress')).toBeOnTheScreen();
  });

  it('shows a plain failure with a retry', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.provision = { status: 'failed', reason: 'internal' };
    await renderFlow(vault);
    await press('create');
    await press('backup-later');
    expect(await screen.findByText(copy.onboarding.failed.keys)).toBeOnTheScreen();
    vault.results.provision = { status: 'provisioned', presenceKeys: true };
    await press('failed-retry');
    expect(await screen.findByTestId('step-biometrics')).toBeOnTheScreen();
  });

  it('imports a phrase and offers a backup file', async () => {
    const vault = fakeVault({ exists: false });
    await renderFlow(vault);
    await press('have-wallet');
    await press('import-phrase');
    await screen.findByTestId('step-biometrics');
    await press('biometrics-skip');
    expect(await screen.findByText(copy.onboarding.fileOfferTitle)).toBeOnTheScreen();
    await press('file-offer-skip');
    expect(await screen.findByTestId('step-duress')).toBeOnTheScreen();
  });

  it('opens on the restore choice after "Forgot PIN?" and restores from a file', async () => {
    const vault = fakeVault({ exists: false });
    await renderFlow(vault, 'restore');
    expect(await screen.findByTestId('step-import')).toBeOnTheScreen();
    await press('import-file');
    expect(await screen.findByTestId('step-biometrics')).toBeOnTheScreen();
    expect(vault.calls).toEqual(['restoreBackup']);
  });

  it('shows the wrong-password message for an unreadable backup', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.restore = { status: 'failed', reason: 'unreadable' };
    await renderFlow(vault, 'restore');
    await press('import-file');
    expect(await screen.findByText(copy.onboarding.failed.unreadable)).toBeOnTheScreen();
  });

  it('shows the second-PIN error without leaving the step', async () => {
    const vault = fakeVault({ exists: false });
    vault.results.duress = 'failed';
    await renderFlow(vault);
    await press('create');
    await press('backup-later');
    await press('biometrics-skip');
    await press('duress-set');
    expect(await screen.findByText(copy.onboarding.secondPinFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('step-duress')).toBeOnTheScreen();
  });

  describe('Android back', () => {
    let press: (() => boolean | null | undefined) | undefined;
    beforeEach(() => {
      press = undefined;
      jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
        press = () => handler({} as never);
        return { remove: jest.fn() };
      });
    });
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('leaves the app from the welcome screen', async () => {
      await renderFlow(fakeVault({ exists: false }));
      await screen.findByTestId('step-welcome');
      expect(press?.()).toBe(false);
    });

    it('asks before discarding a new wallet', async () => {
      const vault = fakeVault({ exists: false });
      await renderFlow(vault);
      await fireEvent.press(await screen.findByTestId('create'));
      await screen.findByTestId('step-backup');
      await act(async () => {
        expect(press?.()).toBe(true);
        await Promise.resolve();
      });
      expect(await screen.findByText(copy.onboarding.discardTitle)).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('discard'));
      expect(await screen.findByTestId('step-welcome')).toBeOnTheScreen();
      expect(vault.calls).toContain('discardSeed');
    });

    it('is blocked once the keys exist', async () => {
      const vault = fakeVault({ exists: false });
      await renderFlow(vault);
      await fireEvent.press(await screen.findByTestId('create'));
      await fireEvent.press(await screen.findByTestId('backup-later'));
      await screen.findByTestId('step-biometrics');
      expect(press?.()).toBe(true);
      expect(screen.getByTestId('step-biometrics')).toBeOnTheScreen();
    });
  });
});
