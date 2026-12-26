import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, BackHandler, Platform } from 'react-native';

import { fakeVault } from '../../test/fakes/vault';
import { lockCopy } from '../copy/lock';
import {
  DeviceWarning,
  NoScreenLock,
  SigningUnavailable,
  WalletUnreadable,
  deviceNoticeFor,
  findingsFor,
} from './DeviceStates';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('S05 no screen lock', () => {
  it('draws the plate page and opens settings', async () => {
    const openSettings = jest.fn();
    await render(
      <NoScreenLock openSettings={openSettings} check={() => false} onResolved={jest.fn()} />,
    );
    expect(screen.getByText(lockCopy.noScreenLock.title)).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.noScreenLock.body(true))).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('open-settings'));
    expect(openSettings).toHaveBeenCalled();
  });

  it('names the screen lock the platform calls it', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await render(
      <NoScreenLock openSettings={jest.fn()} check={() => false} onResolved={jest.fn()} />,
    );
    expect(screen.getByText(lockCopy.noScreenLock.body(false))).toBeOnTheScreen();
    expect(lockCopy.noScreenLock.body(false)).toContain('PIN, pattern or password');
    expect(lockCopy.noScreenLock.body(true)).toContain('passcode');
  });

  it('morphs Checking then says the lock was not found, and can be tried again', async () => {
    jest.useFakeTimers();
    const onResolved = jest.fn();
    await render(
      <NoScreenLock openSettings={jest.fn()} check={() => false} onResolved={onResolved} />,
    );
    await fireEvent.press(screen.getByTestId('recheck-screen-lock'));
    expect(screen.getByLabelText(lockCopy.noScreenLock.recheck.busy)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByLabelText(lockCopy.noScreenLock.recheck.error)).toBeOnTheScreen();
    expect(onResolved).not.toHaveBeenCalled();
    expect(screen.getByTestId('recheck-screen-lock')).toBeEnabled();
  });

  it('shows the lock was found and then carries on', async () => {
    jest.useFakeTimers();
    const onResolved = jest.fn();
    await render(
      <NoScreenLock openSettings={jest.fn()} check={() => true} onResolved={onResolved} />,
    );
    await fireEvent.press(screen.getByTestId('recheck-screen-lock'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByLabelText(lockCopy.noScreenLock.recheck.done)).toBeOnTheScreen();
    expect(onResolved).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(800);
    });
    expect(onResolved).toHaveBeenCalledTimes(1);
  });

  it('carries on at once when the person returns from settings with a lock set', async () => {
    const onResolved = jest.fn();
    let locked = false;
    let change: ((next: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      change = handler as (next: string) => void;
      return { remove: jest.fn() };
    });
    await render(
      <NoScreenLock openSettings={jest.fn()} check={() => locked} onResolved={onResolved} />,
    );
    await act(() => {
      change?.('active');
    });
    expect(onResolved).not.toHaveBeenCalled();
    locked = true;
    await act(() => {
      change?.('active');
    });
    expect(onResolved).toHaveBeenCalledTimes(1);
  });
});

describe('S06 signing unavailable', () => {
  it('lists what to try and retries with a morphing button', async () => {
    jest.useFakeTimers();
    const onRetry = jest.fn();
    await render(<SigningUnavailable onRetry={onRetry} />);
    expect(screen.getByText(lockCopy.unavailable.title)).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.unavailable.steps[0].title)).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.unavailable.steps[1].hint)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('unavailable-retry'));
    expect(onRetry).toHaveBeenCalled();
    expect(screen.getByLabelText(lockCopy.unavailable.retry.busy)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1200);
    });
    expect(screen.getByLabelText(lockCopy.unavailable.retry.error)).toBeOnTheScreen();
  });
});

describe('S07 wallet unreadable', () => {
  it('says Opening while it works and that it still cannot read them if the screen stays', async () => {
    jest.useFakeTimers();
    await render(<WalletUnreadable onRetry={() => Promise.resolve()} onRestore={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('unreadable-retry'));
    expect(screen.getByLabelText(lockCopy.unreadable.retry.busy)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1200);
    });
    expect(screen.getByLabelText(lockCopy.unreadable.retry.error)).toBeOnTheScreen();
  });

  it('offers restore without needing the retry', async () => {
    const onRestore = jest.fn();
    await render(<WalletUnreadable onRetry={() => Promise.resolve()} onRestore={onRestore} />);
    await fireEvent.press(screen.getByTestId('unreadable-restore'));
    expect(onRestore).toHaveBeenCalled();
  });
});

describe('S09 device warning', () => {
  it('shows at most three findings in words, never blocks, and blocks screenshots', async () => {
    const vault = fakeVault();
    const onContinue = jest.fn();
    await render(
      <DeviceWarning
        vault={vault}
        kind="compromised"
        signals={['su_binary', 'magisk', 'test_keys', 'writable_system']}
        onContinue={onContinue}
      />,
    );
    expect(screen.getByText(lockCopy.deviceWarning.compromisedTitle)).toBeOnTheScreen();
    expect(screen.getByText(lockCopy.deviceWarning.compromisedBody(true))).toBeOnTheScreen();
    expect(
      findingsFor('compromised', ['su_binary', 'magisk', 'test_keys', 'writable_system']),
    ).toHaveLength(3);
    expect(screen.getByTestId('device-understand')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('device-understand'));
    expect(onContinue).toHaveBeenCalled();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('draws the kit page for a rooted phone with the expander closed until asked', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await render(
      <DeviceWarning vault={fakeVault()} kind="compromised" signals={[]} onContinue={jest.fn()} />,
    );
    expect(screen.getByText(lockCopy.deviceWarning.compromisedBody(false))).toBeOnTheScreen();
    expect(screen.queryByText(lockCopy.deviceWarning.compromisedDetail(false))).toBeNull();
    await fireEvent.press(screen.getByLabelText(lockCopy.deviceWarning.whatThisMeans));
    expect(screen.getByText(lockCopy.deviceWarning.compromisedDetail(false))).toBeOnTheScreen();
    expect(screen.queryByTestId('device-safety')).toBeNull();
  });

  it('treats Android Back as continue, and opens the safety tips', async () => {
    let back: (() => boolean | null | undefined) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
      back = () => handler({} as never);
      return { remove: jest.fn() };
    });
    const onContinue = jest.fn();
    await render(
      <DeviceWarning vault={fakeVault()} kind="tampered" signals={[]} onContinue={onContinue} />,
    );
    expect(screen.getByText(lockCopy.deviceWarning.tamperedTitle)).toBeOnTheScreen();
    await act(() => {
      back?.();
    });
    expect(onContinue).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('device-safety'));
    expect(await screen.findByText(lockCopy.deviceWarning.tips[0])).toBeOnTheScreen();
  });

  it('picks the more serious notice when both apply', () => {
    expect(deviceNoticeFor({ device: 'compromised', app: 'tampered', signals: [] })).toBe(
      'tampered',
    );
    expect(deviceNoticeFor({ device: 'compromised', app: 'verified', signals: [] })).toBe(
      'compromised',
    );
    expect(deviceNoticeFor({ device: 'clean', app: 'unverified_build', signals: [] })).toBeNull();
  });
});
