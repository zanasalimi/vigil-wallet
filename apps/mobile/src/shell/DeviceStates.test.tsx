import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, BackHandler } from 'react-native';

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
  it('opens settings and says nothing is wrong until a recheck fails', async () => {
    const openSettings = jest.fn();
    await render(
      <NoScreenLock openSettings={openSettings} check={() => false} onResolved={jest.fn()} />,
    );
    expect(screen.getByText(lockCopy.noScreenLock.title)).toBeOnTheScreen();
    expect(screen.queryByTestId('no-screen-lock-error')).toBeNull();
    await fireEvent.press(screen.getByTestId('open-settings'));
    expect(openSettings).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('recheck-screen-lock'));
    expect(screen.getByText(lockCopy.noScreenLock.stillNone)).toBeOnTheScreen();
  });

  it('carries on once a lock is set, by the button or on returning to the app', async () => {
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
    locked = true;
    await act(() => {
      change?.('active');
    });
    expect(onResolved).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('recheck-screen-lock'));
    expect(onResolved).toHaveBeenCalledTimes(2);
  });
});

describe('S06 signing unavailable', () => {
  it('retries, and opens the learn sheet', async () => {
    const onRetry = jest.fn();
    await render(<SigningUnavailable onRetry={onRetry} />);
    expect(screen.getByText(lockCopy.unavailable.title)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('unavailable-retry'));
    expect(onRetry).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('unavailable-learn'));
    expect(await screen.findByText(lockCopy.unavailable.learnBody)).toBeOnTheScreen();
  });
});

describe('S07 wallet unreadable', () => {
  it('shows the retry as loading while it works and the slow line after two seconds', async () => {
    jest.useFakeTimers();
    let finish: (() => void) | undefined;
    const onRetry = () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      });
    await render(<WalletUnreadable onRetry={onRetry} onRestore={jest.fn()} />);
    await fireEvent.press(screen.getByTestId('unreadable-retry'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2500);
    });
    expect(screen.getByTestId('unreadable-slow')).toBeOnTheScreen();
    await act(() => {
      finish?.();
    });
    expect(screen.queryByTestId('unreadable-slow')).toBeNull();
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
    expect(
      findingsFor('compromised', ['su_binary', 'magisk', 'test_keys', 'writable_system']),
    ).toHaveLength(3);
    expect(screen.getByTestId('device-understand')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('device-understand'));
    expect(onContinue).toHaveBeenCalled();
    expect(vault.calls).toContain('setScreenSecure:true');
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
