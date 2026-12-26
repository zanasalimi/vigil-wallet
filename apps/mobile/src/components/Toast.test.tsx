import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { setReduceMotion } from '../motion/reduceMotion';
import { theme } from '../theme';
import { island, snackbar, toastExtendedDurationMs, toastResumeMs } from './metrics';
import { haptic } from './haptics';
import { Toast, toastAppearances, toastKinds, type ToastAppearance } from './Toast';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

let mockInsetTop = 47;
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: mockInsetTop, bottom: 34, left: 0, right: 0 }),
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
  mockInsetTop = 47;
});

describe('Toast', () => {
  it('leaves the capsule after 2.6 seconds', async () => {
    const onDismiss = jest.fn();
    await render(<Toast visible message="Address copied" onDismiss={onDismiss} />);
    expect(theme.motion.duration['toast-capsule']).toBe(2600);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(theme.motion.duration['toast-capsule'] - 1);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps the snackbar 800 ms longer than the capsule', async () => {
    const onDismiss = jest.fn();
    await render(
      <Toast visible appearance="snackbar" message="Address copied" onDismiss={onDismiss} />,
    );
    expect(theme.motion.duration['toast-snackbar'] - theme.motion.duration['toast-capsule']).toBe(
      800,
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(theme.motion.duration['toast-snackbar'] - 1);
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
      await jest.advanceTimersByTimeAsync(theme.motion.duration['toast-snackbar'] * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('restarts the countdown for a new message', async () => {
    const onDismiss = jest.fn();
    const { rerender } = await render(<Toast visible message="First" onDismiss={onDismiss} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    await rerender(<Toast visible message="Second" onDismiss={onDismiss} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(theme.motion.duration['toast-capsule'] - 100);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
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
      await jest.advanceTimersByTimeAsync(theme.motion.duration['toast-snackbar'] + 100);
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
      await jest.advanceTimersByTimeAsync(theme.motion.duration['toast-snackbar'] + 100);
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

  it('starts as the closed island with a fully rounded end', async () => {
    await render(<Toast visible appearance="capsule" message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast-body')).toHaveStyle({
      width: island.closed.width,
      height: island.closed.height,
      borderRadius: island.closed.height / 2,
    });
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
    expect(screen.getByTestId('toast-body')).toHaveStyle({
      borderRadius: theme.radius.snackbar,
      backgroundColor: theme.color.background.snackbar,
      minHeight: snackbar.minHeight,
    });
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
      height: snackbar.actionHeight,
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

  it('caps the snackbar width at 480 so a wide window keeps it a card', async () => {
    await render(<Toast visible appearance="snackbar" message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast-body')).toHaveStyle({ maxWidth: 480 });
  });

  it('clears a tab bar by its measured height on Android', async () => {
    Platform.OS = 'android';
    await render(<Toast visible bottomOffset={64} message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast')).toHaveStyle({ bottom: 34 + 64 + theme.space['2'] });
  });
});

describe('Toast kit geometry', () => {
  it('hangs the capsule 11 below the top edge on a phone with the island', async () => {
    mockInsetTop = 59;
    await render(<Toast visible message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast')).toHaveStyle({ top: island.top });
  });

  it('hangs the capsule under the notch on a phone without the island', async () => {
    await render(<Toast visible message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast')).toHaveStyle({ top: 47 + theme.space['2'] });
  });

  it('sizes the open capsule 354 by 64, its disc 40 and its radius half the height', async () => {
    await render(<Toast visible message="Hi" onDismiss={jest.fn()} />);
    expect(island.open).toEqual({ width: 354, height: 64 });
    expect(island.closed).toEqual({ width: 124, height: 36 });
    expect(screen.getByTestId('toast-content')).toHaveStyle({ height: 64 });
    expect(screen.getByTestId('toast-body')).toHaveStyle({
      backgroundColor: theme.color.background.island,
    });
  });

  it.each([
    ['success', theme.color.status['safe-bg']],
    ['warning', theme.color.status['warning-bg']],
    ['error', theme.color.status['danger-bg']],
  ] as const)('tints the capsule disc for a %s toast', async (kind, fill) => {
    await render(<Toast visible kind={kind} message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByTestId('toast-content').children[0]).toHaveStyle({
      backgroundColor: fill,
      height: island.disc,
      width: island.disc,
    });
  });

  it('sets the snackbar text 14.5 at weight 500 and the action in the link blue', async () => {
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
    expect(screen.getByText('Hidden')).toHaveStyle({ fontSize: theme.typography.message.fontSize });
    expect(screen.getByText('Undo')).toHaveStyle({ color: theme.color.text.link });
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveStyle({
      borderRadius: snackbar.actionRadius,
    });
  });

  it('gives the action a hit area the size of the platform minimum', async () => {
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
    const reach = (theme.size['touch-min-ios'] - snackbar.actionHeight) / 2;
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveProp('hitSlop', {
      top: reach,
      bottom: reach,
    });
  });

  it('waits 2.5 seconds after a swipe that did not dismiss', () => {
    expect(toastResumeMs).toBe(2500);
  });
});

describe('Toast leaving', () => {
  it('stays on screen until its spring finishes after it is told to leave', async () => {
    const { rerender } = await render(<Toast visible message="Hi" onDismiss={jest.fn()} />);
    await rerender(<Toast visible={false} message="Hi" onDismiss={jest.fn()} />);
    expect(screen.getByText('Hi')).toBeOnTheScreen();
  });

  it('puts a small caption above the message in the capsule, as the island does', async () => {
    await render(
      <Toast
        visible
        appearance="capsule"
        caption="Disconnected"
        message="Uniswap"
        onDismiss={jest.fn()}
      />,
    );
    expect(screen.getByTestId('toast-caption')).toHaveTextContent('Disconnected');
    expect(screen.getByText('Uniswap')).toBeOnTheScreen();
  });

  it('joins the caption and the message in one line on the snackbar', async () => {
    await render(
      <Toast
        visible
        appearance="snackbar"
        caption="Disconnected"
        message="Uniswap"
        onDismiss={jest.fn()}
      />,
    );
    expect(screen.getByText('Disconnected Uniswap')).toBeOnTheScreen();
  });

  it('draws no caption line when none is given', async () => {
    await render(<Toast visible appearance="capsule" message="Hi" onDismiss={jest.fn()} />);
    expect(screen.queryByTestId('toast-caption')).toBeNull();
  });
});

describe('Toast logo and trailing text', () => {
  it('shows a logo tile with a check badge in place of the status disc', async () => {
    await render(
      <Toast
        visible
        appearance="capsule"
        logo={<View testID="tile" />}
        message="Sent"
        onDismiss={jest.fn()}
      />,
    );
    expect(screen.getByTestId('toast-logo')).toBeOnTheScreen();
    expect(screen.getByTestId('tile')).toBeOnTheScreen();
  });

  it('draws a trailing figure at the end of the capsule', async () => {
    await render(
      <Toast visible appearance="capsule" message="Sent" trailing="$40.00" onDismiss={jest.fn()} />,
    );
    expect(screen.getByTestId('toast-trailing')).toHaveTextContent('$40.00');
  });

  it('draws neither when none are given', async () => {
    await render(<Toast visible appearance="capsule" message="Sent" onDismiss={jest.fn()} />);
    expect(screen.queryByTestId('toast-logo')).toBeNull();
    expect(screen.queryByTestId('toast-trailing')).toBeNull();
  });

  it('shows the logo and trailing figure under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    await render(
      <Toast
        visible
        appearance="capsule"
        logo={<View testID="tile" />}
        message="Sent"
        trailing="$40.00"
        onDismiss={jest.fn()}
      />,
    );
    expect(screen.getByTestId('toast-logo', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByTestId('toast-trailing', { includeHiddenElements: true })).toBeOnTheScreen();
    await act(() => {
      setReduceMotion(false);
    });
  });
});
