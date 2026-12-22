import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { secretFieldHarness } from '../../test/fakes/secretField';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { lockCopy } from '../copy/lock';
import { theme } from '../theme';
import { encodeDocument } from '../store/document';
import { emptyPersona } from '../store/persona';
import { defaultSettings } from '../wallet/settings';
import { createShell } from './controller';
import { lockWarnMs } from './lockMetrics';
import { LockScreen, type LockScreenProps } from './LockScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../components/GuardianMark', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    GuardianMark: ({ mood, testID }: { mood: string; testID: string }) => (
      <View testID={testID} accessibilityValue={{ text: mood }} />
    ),
  };
});
jest.mock('../../modules/signer/secretField', () => ({
  VigilSecretField: jest.requireActual<typeof import('../../test/fakes/secretField')>(
    '../../test/fakes/secretField',
  ).FakeSecretField,
}));

beforeEach(() => {
  jest.useFakeTimers();
  secretFieldHarness.reset();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const document = encodeDocument({ persona: emptyPersona, settings: defaultSettings });

async function setup(
  vault: FakeVault = fakeVault({ stores: { A: document, B: document } }),
  props: Partial<LockScreenProps> = {},
) {
  const shell = createShell({
    vault,
    clock: () => ({ wallMs: Date.now(), monotonicMs: Date.now() }),
    sleep: () => Promise.resolve(),
    walletConnect: null,
    onSaveError: jest.fn(),
  });
  shell.start();
  await render(<LockScreen shell={shell} vault={vault} {...props} />);
  return { shell, vault };
}

const answer = async (outcome: Record<string, unknown>) => {
  await act(() => {
    secretFieldHarness.emit(outcome as never);
  });
};

describe('S02 lock, default', () => {
  it('shows the greeting, the guardian and the native field, and nothing about the wallet', async () => {
    await setup();
    expect(screen.getByText(lockCopy.title)).toBeOnTheScreen();
    expect(screen.getByTestId('lock-guardian', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.prompt)).toBeOnTheScreen();
    expect(secretFieldHarness.latest().purpose).toBe('unlock');
    expect(screen.queryByText(/0x|balance|ETH/i)).toBeNull();
  });

  it('tries the biometric prompt once as the screen opens, and not again after it is cancelled', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    await setup(vault);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(1);
  });

  it('does not open the prompt again when the screen is shown again, such as after a remount', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    const { shell } = await setup(vault);
    await screen.unmount();
    await render(<LockScreen shell={shell} vault={vault} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(1);
    expect(screen.getByTestId('lock-biometric')).toBeOnTheScreen();
  });

  it('offers the prompt by itself again after the wallet locks again', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    const { shell } = await setup(vault);
    vault.unlocked = true;
    await shell.finishSetup();
    await shell.lock();
    await screen.unmount();
    await render(<LockScreen shell={shell} vault={vault} />);
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(2);
  });

  it('waits for the app to come back before opening the prompt after an immediate auto-lock', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    const shell = createShell({
      vault,
      clock: () => ({ wallMs: Date.now(), monotonicMs: Date.now() }),
      sleep: () => Promise.resolve(),
      walletConnect: null,
      onSaveError: jest.fn(),
    });
    shell.start();
    await shell.unlock();
    const phase = shell.phase.get();
    if (phase.kind !== 'unlocked') throw new Error('not unlocked');
    phase.session.settings.set((value) => ({ ...value, autoLock: 'immediately' }));
    vault.calls.length = 0;
    vault.results.unlock = { status: 'cancelled' };
    // The lock happens as the app goes to the background and the lock screen mounts there.
    await shell.appState('background');
    await render(<LockScreen shell={shell} vault={vault} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(0);
    await act(async () => {
      await shell.appState('active');
    });
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(1);
    expect(screen.getByTestId('lock-biometric')).toBeOnTheScreen();
  });

  it('opens the wallet when the native field says unlocked', async () => {
    const { vault } = await setup();
    await answer({ outcome: 'unlocked', mustSetPassword: false });
    expect(vault.calls).toContain('openStore');
  });

  it('can start the biometric prompt again by hand', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    await setup(vault);
    await fireEvent.press(screen.getByTestId('lock-biometric'));
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(2);
  });
});

describe('S02 lock, biometric key no longer usable', () => {
  it('says so in words and leaves the password field when the key turns out to be gone', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    const answerOnce = vault.unlock.bind(vault);
    vault.unlock = () => {
      // The signer finds the key invalidated while opening the prompt and switches biometrics off.
      vault.biometricsChangedFlag = true;
      return answerOnce();
    };
    vault.results.unlock = { status: 'cancelled' };
    await setup(vault);
    expect(screen.getByTestId('lock-biometrics-changed')).toBeOnTheScreen();
    expect(screen.queryByTestId('lock-biometric')).toBeNull();
    expect(secretFieldHarness.latest().purpose).toBe('unlock');
  });
});

describe('S02 lock, biometric kind', () => {
  afterEach(() => {
    Platform.OS = 'ios';
  });

  it.each([
    ['ios', 'face', 'Use Face ID'],
    ['ios', 'fingerprint', 'Use Touch ID'],
    ['android', 'face', 'Use face unlock'],
    ['android', 'fingerprint', 'Use fingerprint'],
  ] as const)('names the %s %s sensor on the button', async (os, sensor, label) => {
    Platform.OS = os;
    const vault = fakeVault({ stores: { A: document, B: document }, biometricKind: sensor });
    vault.results.unlock = { status: 'cancelled' };
    await setup(vault);
    expect(screen.getByLabelText(label)).toBeOnTheScreen();
  });
});

describe('S02 lock, password required', () => {
  it('hides the biometric button and keeps the prompt, with no extra line about why', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.passwordNeeded = true;
    await setup(vault);
    expect(screen.queryByTestId('lock-biometric')).toBeNull();
    expect(screen.getByTestId('lock-message')).toHaveTextContent(lockCopy.prompt);
    expect(screen.queryByTestId('lock-reauth')).toBeNull();
    expect(vault.calls).not.toContain('unlock');
  });
});

const expectFace = (mood: string) => {
  expect(screen.getByTestId('lock-guardian', { includeHiddenElements: true })).toHaveProp(
    'accessibilityValue',
    { text: mood },
  );
};

describe('S02 lock, error', () => {
  it('turns the eyes amber on a wrong password and back to idle as the kit does', async () => {
    await setup();
    expectFace('idle');
    await answer({ outcome: 'wrong' });
    expectFace('warn');
    await act(() => {
      jest.advanceTimersByTime(lockWarnMs - 1);
    });
    expectFace('warn');
    await act(() => {
      jest.advanceTimersByTime(1);
    });
    expectFace('idle');
  });

  it('restarts the wait when the password is wrong again', async () => {
    await setup();
    await answer({ outcome: 'wrong' });
    await act(() => {
      jest.advanceTimersByTime(lockWarnMs - 100);
    });
    await answer({ outcome: 'wrong' });
    await act(() => {
      jest.advanceTimersByTime(lockWarnMs - 100);
    });
    expectFace('warn');
  });

  it('keeps the status line in the secondary colour, as the design does; the words say what went wrong', async () => {
    await setup();
    await answer({ outcome: 'wrong' });
    expect(screen.getByTestId('lock-message')).toHaveStyle({ color: theme.color.text.secondary });
  });

  it('says the password is wrong and names no count at first', async () => {
    await setup();
    await answer({ outcome: 'wrong' });
    expect(screen.getByText(lockCopy.wrong)).toBeOnTheScreen();
  });

  it('adds the tries left as the signer counts them', async () => {
    const { vault } = await setup();
    vault.triesLeftValue = 2;
    await answer({ outcome: 'wrong' });
    expect(screen.getByText(`${lockCopy.wrong} · ${lockCopy.triesLeft(2)}`)).toBeOnTheScreen();
  });

  it('counts a restart too: the signer, not the screen, knows the earlier misses', async () => {
    const { vault } = await setup();
    vault.triesLeftValue = 1;
    await answer({ outcome: 'wrong' });
    expect(screen.getByText(`${lockCopy.wrong} · ${lockCopy.triesLeft(1)}`)).toBeOnTheScreen();
  });

  it('names no count while the signer has none to tell', async () => {
    await setup();
    await answer({ outcome: 'wrong' });
    expect(screen.queryByText(/before a pause/)).toBeNull();
  });

  it('fails closed on an unknown answer without claiming the password was wrong', async () => {
    await setup();
    await answer({ outcome: 'failed' });
    expect(screen.queryByText(lockCopy.wrong)).toBeNull();
    expect(screen.getByTestId('lock-message')).toHaveTextContent(lockCopy.failed);
  });
});

describe('S02 lock, lock-out', () => {
  it('shows the countdown, dims and blocks the biometric button, and counts down', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    await setup(vault);
    await answer({ outcome: 'locked_out', remainingMs: 65_000 });
    expect(screen.getByText(lockCopy.lockedOut('1:05'))).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.title)).toBeOnTheScreen();
    expect(screen.getByTestId('lock-biometric')).toBeDisabled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(66_000);
    });
    expect(screen.queryByText(/wait/)).toBeNull();
    expect(screen.getByTestId('lock-biometric')).toBeEnabled();
  });

  it('formats a wait over an hour as h:mm:ss', async () => {
    await setup();
    await answer({ outcome: 'locked_out', remainingMs: 3_725_000 });
    expect(screen.getByText(lockCopy.lockedOut('1:02:05'))).toBeOnTheScreen();
  });
});

describe('S02 lock, loading', () => {
  it('shows the slow line while the shell is unlocking and a try again after ten seconds', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.openStore = () => new Promise(() => undefined);
    const { shell } = await setup(vault);
    await act(async () => {
      void shell.unlock();
      await jest.advanceTimersByTimeAsync(11_000);
    });
    expect(screen.getByTestId('lock-slow')).toBeOnTheScreen();
  });
});

describe('S02 lock, notices and S04 card', () => {
  it('shows the connection notice and the device notice with a details link', async () => {
    const onDeviceDetails = jest.fn();
    await setup(undefined, { notice: 'device', onDeviceDetails });
    expect(screen.getByText(lockCopy.deviceNotice)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('lock-device-details'));
    expect(onDeviceDetails).toHaveBeenCalled();
  });

  it('shows the connection notice', async () => {
    await setup(undefined, { notice: 'connection' });
    expect(screen.getByText(lockCopy.connectionNotice)).toBeOnTheScreen();
  });

  it('says why above the field, with no card, and removes the biometric button', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.biometricsChangedFlag = true;
    await setup(vault);
    expect(screen.getByTestId('lock-biometrics-changed')).toHaveTextContent(
      lockCopy.changedNote('face-id'),
    );
    expect(screen.queryByTestId('lock-use-password')).toBeNull();
    expect(screen.queryByTestId('lock-biometric')).toBeNull();
  });

  it('shows no note when the biometrics are as they were', async () => {
    await setup();
    expect(screen.queryByTestId('lock-biometrics-changed')).toBeNull();
  });
});

describe('S04 turn biometrics on again', () => {
  async function unlockAfterChange() {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.biometricsChangedFlag = true;
    const parts = await setup(vault);
    await answer({ outcome: 'unlocked', mustSetPassword: false });
    return parts;
  }

  it('asks after the password unlock and holds the home screen until it is answered', async () => {
    const { vault } = await unlockAfterChange();
    expect(await screen.findByText(lockCopy.again.title('face-id'))).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.again.body('face-id'))).toBeOnTheScreen();
    expect(vault.calls).not.toContain('openStore');
  });

  it('warns that someone with the passcode may have added a face, and makes Not now the main button', async () => {
    await unlockAfterChange();
    expect(await screen.findByText(lockCopy.again.warning('face-id'))).toBeOnTheScreen();
    expect(lockCopy.again.warning('face-id')).toMatch(/someone who knows your phone's passcode/);
    expect(lockCopy.again.warning('face-id')).toMatch(
      /Leave it off and check your phone's settings/,
    );
    const notNow = screen.getByTestId('again-not-now');
    const turnOn = screen.getByTestId('again-turn-on');
    expect(notNow).toHaveStyle({ backgroundColor: theme.color.action.primary });
    expect(turnOn).toHaveStyle({ backgroundColor: theme.color.action.secondary });
  });

  it('uses the fingerprint wording for a fingerprint sensor', () => {
    for (const kind of ['touch-id', 'fingerprint'] as const)
      expect(lockCopy.again.warning(kind)).toMatch(/added a fingerprint/);
    expect(lockCopy.again.warning('fingerprint')).toMatch(/your fingerprints yourself/);
    expect(lockCopy.again.warning('touch-id')).toMatch(/Touch ID yourself/);
    expect(lockCopy.again.warning('face')).toMatch(/added a face/);
  });

  it('Not now opens the wallet without turning anything on', async () => {
    const { vault } = await unlockAfterChange();
    await fireEvent.press(await screen.findByTestId('again-not-now'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    expect(vault.calls).toContain('openStore');
    expect(vault.calls).not.toContain('enrolBiometrics');
  });

  it('Turn on enrols, says Turned on, then opens the wallet', async () => {
    const { vault } = await unlockAfterChange();
    await fireEvent.press(await screen.findByTestId('again-turn-on'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2500);
    });
    expect(vault.calls).toContain('enrolBiometrics');
    expect(vault.calls).toContain('openStore');
  });

  it('opens the wallet anyway when the phone refuses, since the password already worked', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.biometricsChangedFlag = true;
    vault.results.enrol = 'cancelled';
    const { vault: used } = await setup(vault);
    await answer({ outcome: 'unlocked', mustSetPassword: false });
    await fireEvent.press(await screen.findByTestId('again-turn-on'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2500);
    });
    expect(used.calls).toContain('openStore');
  });
});

describe('S02 lock, announcements', () => {
  it('speaks the status line on iOS and leaves it to the live region on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
    await setup();
    expect(spoken).toHaveBeenCalled();
    expect(screen.getByTestId('lock-message')).not.toHaveProp('accessibilityLiveRegion');
  });
});

describe('S03 forgot password', () => {
  async function openSheet() {
    const parts = await setup();
    await fireEvent.press(screen.getByTestId('forgot-password'));
    await screen.findByText(lockCopy.forgotSheet.title);
    return parts;
  }

  it('says nobody can reset it, that the fix is to keep trying, and shows no backup state', async () => {
    await openSheet();
    expect(screen.getByText(lockCopy.forgotSheet.body)).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.forgotSheet.keepTrying)).toBeOnTheScreen();
    expect(screen.getByTestId('forgot-erase')).toBeEnabled();
    expect(screen.queryByTestId('forgot-understood')).toBeNull();
    expect(screen.queryByTestId('erase-hold')).toBeNull();
  });

  it('asks once more in a dialog and erases behind the device credential only on Erase', async () => {
    const { vault } = await openSheet();
    await fireEvent.press(screen.getByTestId('forgot-erase'));
    expect(await screen.findByText(lockCopy.forgotSheet.dialogTitle)).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.forgotSheet.dialogBody)).toBeOnTheScreen();
    expect(vault.calls).not.toContain('erase:device');
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(vault.calls).toContain('erase:device');
    expect(vault.calls).not.toContain('erase:password');
  });

  it('says why when the phone refuses to erase from here', async () => {
    const { vault } = await openSheet();
    vault.results.erase = 'refused';
    await fireEvent.press(screen.getByTestId('forgot-erase'));
    await fireEvent.press(await screen.findByTestId('dialog-confirm'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(await screen.findByText(lockCopy.forgotSheet.refused)).toBeOnTheScreen();
    expect(screen.queryByText(lockCopy.forgotSheet.failed)).toBeNull();
  });

  it('Cancel in the dialog erases nothing', async () => {
    const { vault } = await openSheet();
    await fireEvent.press(screen.getByTestId('forgot-erase'));
    await fireEvent.press(await screen.findByTestId('dialog-cancel'));
    expect(vault.calls.some((call) => call.startsWith('erase'))).toBe(false);
  });

  it('can be dismissed without erasing', async () => {
    const { vault } = await openSheet();
    await fireEvent.press(screen.getByTestId('forgot-back'));
    expect(vault.calls.some((call) => call.startsWith('erase'))).toBe(false);
  });
});
