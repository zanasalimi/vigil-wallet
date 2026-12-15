import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { theme } from '../theme';
import { toastDurationMs, toastExtendedDurationMs } from './metrics';
import { haptic } from './haptics';
import { Toast, toastAppearances, toastKinds, type ToastAppearance } from './Toast';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

let announce: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
  announce.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Platform.OS = 'ios';
});

describe('Toast', () => {
  it('dismisses itself after 4 seconds', async () => {
    const onDismiss = jest.fn();
    await render(<Toast visible message="Address copied" onDismiss={onDismiss} />);
    expect(toastDurationMs).toBe(4000);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(toastDurationMs - 1);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders nothing while hidden and never dismisses', async () => {
    const onDismiss = jest.fn();
    await render(<Toast visible={false} message="Address copied" onDismiss={onDismiss} />);
    expect(screen.queryByText('Address copied')).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(toastDurationMs * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('restarts the countdown for a new message', async () => {
    const onDismiss = jest.fn();
    const { rerender } = await render(<Toast visible message="First" onDismiss={onDismiss} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });
    await rerender(<Toast visible message="Second" onDismiss={onDismiss} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('announces the message once on iOS', async () => {
    await render(<Toast visible message="Address copied" onDismiss={jest.fn()} />);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Address copied');
    expect(screen.getByTestId('toast')).not.toHaveProp('accessibilityLiveRegion');
  });

  it('leaves the announcement to the live region on Android', async () => {
    Platform.OS = 'android';
    await render(<Toast visible message="Address copied" onDismiss={jest.fn()} />);
    expect(announce).not.toHaveBeenCalled();
    expect(screen.getByTestId('toast')).toHaveProp('accessibilityLiveRegion', 'polite');
  });

  it('stays longer when it carries an action', async () => {
    const onDismiss = jest.fn();
    await render(
      <Toast
        visible
        message="Sent"
        actionLabel="Undo"
        onAction={jest.fn()}
        onDismiss={onDismiss}
      />,
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(toastDurationMs + 100);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(toastExtendedDurationMs);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('stays longer while a screen reader is running', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    const onDismiss = jest.fn();
    await render(<Toast visible message="Address copied" onDismiss={onDismiss} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(toastDurationMs + 100);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(toastExtendedDurationMs);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('does not announce a hidden toast', async () => {
    await render(<Toast visible={false} message="Address copied" onDismiss={jest.fn()} />);
    expect(announce).not.toHaveBeenCalled();
  });
});

describe('Toast appearances', () => {
  it('defaults to a capsule on iOS and a snackbar on Android', async () => {
    Platform.OS = 'ios';
    const ios = await render(<Toast visible message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast')).toHaveStyle({ top: 47 + theme.space['2'] });
    await ios.unmount();
    Platform.OS = 'android';
    await render(<Toast visible message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast')).toHaveStyle({ bottom: 34 + theme.space['2'] });
  });

  it.each(toastAppearances)('%s shows the message', async (appearance: ToastAppearance) => {
    await render(
      <Toast visible appearance={appearance} message="Address copied" onDismiss={jest.fn()} />,
    );
    expect(screen.getByText('Address copied')).toBeOnTheScreen();
  });

  it('is a fully rounded capsule', async () => {
    await render(<Toast visible appearance="capsule" message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast-body')).toHaveStyle({ borderRadius: theme.radius.full });
  });

  it('is a rounded-rectangle snackbar with a visible action', async () => {
    const onAction = jest.fn();
    await render(
      <Toast
        visible
        appearance="snackbar"
        message="Transaction hidden"
        actionLabel="Undo"
        onAction={onAction}
        onDismiss={jest.fn()}
      />,
    );
    expect(screen.getByTestId('toast-body')).toHaveStyle({ borderRadius: theme.radius.sm });
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('keeps the action reachable at the touch minimum', async () => {
    await render(
      <Toast
        visible
        appearance="snackbar"
        message="Hidden"
        actionLabel="Undo"
        onAction={jest.fn()}
        onDismiss={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveStyle({
      minHeight: theme.size['touch-min-ios'],
    });
  });

  it('has no action button when none is given', async () => {
    await render(<Toast visible message="Copied" onDismiss={jest.fn()} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Toast kit parity', () => {
  it('stays 8 seconds with an action', () => {
    expect(toastExtendedDurationMs).toBe(8000);
  });

  it.each(toastKinds)('taps the %s haptic when it appears', async (kind) => {
    jest.mocked(haptic).mockClear();
    await render(<Toast visible kind={kind} message="Hi" onDismiss={jest.fn()} />);
    expect(haptic).toHaveBeenCalledWith(kind);
  });

  it('caps its width at 480 so a wide window keeps it a capsule', async () => {
    await render(<Toast visible message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast-body')).toHaveStyle({ maxWidth: 480 });
  });

  it('clears a tab bar by its measured height on Android', async () => {
    Platform.OS = 'android';
    await render(<Toast visible bottomOffset={64} message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast')).toHaveStyle({ bottom: 34 + 64 + theme.space['2'] });
  });
});
