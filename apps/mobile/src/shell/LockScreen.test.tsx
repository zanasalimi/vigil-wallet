import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { encodeDocument } from '../store/document';
import { emptyPersona } from '../store/persona';
import { defaultSettings } from '../wallet/settings';
import { createShell } from './controller';
import { LockScreen } from './LockScreen';
import { PrivacyCover } from './PrivacyCover';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

const document = encodeDocument({ persona: emptyPersona, settings: defaultSettings });

async function setup(vault: FakeVault = fakeVault({ stores: { A: document, B: document } })) {
  const shell = createShell({
    vault,
    clock: () => ({ wallMs: Date.now(), monotonicMs: Date.now() }),
    sleep: () => Promise.resolve(),
    walletConnect: null,
    onSaveError: jest.fn(),
  });
  shell.start();
  await render(<LockScreen shell={shell} vault={vault} />);
  return { shell, vault };
}

describe('LockScreen announcements', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('speaks the status line on iOS', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
    spoken.mockClear();
    await setup();
    expect(spoken).toHaveBeenCalled();
    expect(screen.getByTestId('lock-message')).not.toHaveProp('accessibilityLiveRegion');
  });

  it('leaves it to the live region on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
    spoken.mockClear();
    await setup();
    expect(spoken).not.toHaveBeenCalled();
    expect(screen.getByTestId('lock-message')).toHaveProp('accessibilityLiveRegion', 'polite');
  });
});

describe('LockScreen', () => {
  it('shows only the greeting and opens the native PIN pad on its own', async () => {
    const { vault } = await setup();
    expect(await screen.findByText(copy.lock.title)).toBeOnTheScreen();
    expect(screen.getByText(copy.lock.pin)).toBeOnTheScreen();
    expect(vault.calls).toContain('unlock');
  });

  it('greets with the guardian above the title', async () => {
    await setup();
    expect(await screen.findByLabelText(copy.guardian.idle)).toBeOnTheScreen();
  });

  it('shows no account, balance, address or network', async () => {
    await setup();
    const text = JSON.stringify(screen.toJSON());
    expect(text).not.toMatch(/0x[0-9a-fA-F]{6}|Sepolia|Ethereum|Account|Balance/);
  });

  it('can open the pad again by hand after it was dismissed', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    await setup(vault);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    await fireEvent.press(screen.getByTestId('unlock'));
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(2);
  });

  it('does not reopen the pad in a loop after it was dismissed', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    await setup(vault);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(1);
  });

  it('does not ask for the PIN again while setup opens a wallet that is already unlocked', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.unlocked = true;
    vault.openStore = () => new Promise(() => undefined);
    const shell = createShell({
      vault,
      clock: () => ({ wallMs: Date.now(), monotonicMs: Date.now() }),
      sleep: () => Promise.resolve(),
      walletConnect: null,
      onSaveError: jest.fn(),
    });
    void shell.finishSetup();
    await render(<LockScreen shell={shell} vault={vault} />);
    expect(vault.calls).not.toContain('unlock');
  });

  it('shows the unlocking state while the pad checks the PIN', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    let finish: (() => void) | undefined;
    vault.unlock = () =>
      new Promise((resolve) => {
        finish = () => {
          resolve({ status: 'unlocked', mustSetPassword: false });
        };
      });
    await setup(vault);
    expect(await screen.findByText(copy.lock.unlocking)).toBeOnTheScreen();
    expect(screen.getByTestId('unlock')).toBeDisabled();
    await act(async () => {
      finish?.();
      await Promise.resolve();
    });
  });

  describe('lock-out', () => {
    it('shows the guardian concerned, not smiling or idle', async () => {
      const vault = fakeVault();
      vault.lockout = 299_000;
      await setup(vault);
      expect(await screen.findByLabelText(copy.guardian.warn)).toBeOnTheScreen();
    });

    it('shows the countdown, disables unlocking and keeps the pad closed', async () => {
      const vault = fakeVault();
      vault.lockout = 299_000;
      await setup(vault);
      expect(screen.getByText(copy.lock.lockedOutTitle)).toBeOnTheScreen();
      expect(screen.getByText(copy.lock.lockedOut('4:59'))).toBeOnTheScreen();
      expect(screen.getByTestId('unlock')).toBeDisabled();
      expect(vault.calls).not.toContain('unlock');
    });

    it('counts down and re-enables unlocking at zero', async () => {
      const vault = fakeVault();
      vault.lockout = 2000;
      await setup(vault);
      vault.lockout = 1000;
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(screen.getByText(copy.lock.lockedOut('0:01'))).toBeOnTheScreen();
      vault.lockout = 0;
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      expect(screen.getByText(copy.lock.title)).toBeOnTheScreen();
      expect(screen.getByTestId('unlock')).toBeEnabled();
    });

    it('formats a wait over an hour as h:mm:ss', async () => {
      const vault = fakeVault();
      vault.lockout = 3_600_000;
      await setup(vault);
      expect(screen.getByText(copy.lock.lockedOut('1:00:00'))).toBeOnTheScreen();
    });
  });

  describe('Forgot PIN', () => {
    it('explains, then erases behind the device credential only after a full hold', async () => {
      const { vault } = await setup();
      await fireEvent.press(screen.getByTestId('forgot-pin'));
      expect(await screen.findByText(copy.lock.forgotTitle)).toBeOnTheScreen();
      expect(screen.getByText(copy.lock.forgotBody)).toBeOnTheScreen();
      // A tap is not enough.
      await fireEvent.press(screen.getByTestId('erase-hold'));
      expect(vault.calls).not.toContain('erase:device');
      const hold = screen.getByTestId('erase-hold');
      await fireEvent(hold, 'pressIn');
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1300);
      });
      expect(vault.calls).toContain('erase:device');
      expect(vault.calls).not.toContain('erase:password');
    });

    it('can be cancelled without erasing', async () => {
      const { vault } = await setup();
      await fireEvent.press(screen.getByTestId('forgot-pin'));
      await fireEvent.press(await screen.findByTestId('forgot-cancel'));
      expect(vault.calls.some((call) => call.startsWith('erase'))).toBe(false);
    });
  });
});

describe('PrivacyCover', () => {
  it('covers the screen when the app is not in the foreground', async () => {
    await render(<PrivacyCover visible />);
    expect(screen.getByTestId('privacy-cover', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('is absent while the app is active', async () => {
    await render(<PrivacyCover visible={false} />);
    expect(screen.queryByTestId('privacy-cover')).toBeNull();
  });
});
