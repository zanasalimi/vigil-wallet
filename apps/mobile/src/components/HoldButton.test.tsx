import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { theme } from '../theme';
import { haptic } from './haptics';
import { HoldButton, holdButtonSizes, holdButtonStates, holdButtonVariants } from './HoldButton';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

const holdMs = theme.motion.duration['hold-to-confirm'];

function mockScreenReader(enabled: boolean) {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(enabled);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(haptic).mockClear();
  mockScreenReader(false);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function press(duration: number) {
  const button = screen.getByRole('button');
  await fireEvent(button, 'pressIn');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(duration);
  });
  return button;
}

describe('HoldButton hold timing', () => {
  it('lasts 1.2 seconds', () => {
    expect(holdMs).toBe(1200);
  });

  it('does not confirm on a quick tap', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} />);
    const button = await press(80);
    await fireEvent(button, 'pressOut');
    await fireEvent.press(button);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs * 2);
    });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(haptic).not.toHaveBeenCalledWith('success');
    expect(haptic).not.toHaveBeenCalledWith('hold-tick');
  });

  it('does not confirm when released just before the full duration', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} />);
    const button = await press(holdMs - 1);
    await fireEvent(button, 'pressOut');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs);
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('confirms exactly once, when the finger lifts after the full hold', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} />);
    const button = await press(holdMs);
    expect(onConfirm).not.toHaveBeenCalled();
    await fireEvent(button, 'pressOut');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs * 2);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('success');
  });

  it('taps lightly as the hold starts and softly at each quarter, three times before the finish', async () => {
    await render(<HoldButton onConfirm={jest.fn()} />);
    const button = screen.getByRole('button');
    await fireEvent(button, 'pressIn');
    expect(haptic).toHaveBeenCalledWith('primary-press');
    expect(haptic).not.toHaveBeenCalledWith('hold-tick');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs / 4);
    });
    expect(haptic).toHaveBeenCalledTimes(2);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs / 2);
    });
    expect(jest.mocked(haptic).mock.calls.filter(([event]) => event === 'hold-tick')).toHaveLength(
      3,
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs / 4);
    });
    expect(haptic).toHaveBeenLastCalledWith('success');
  });

  it('stops ticking when the hold is let go', async () => {
    await render(<HoldButton onConfirm={jest.fn()} />);
    const button = await press(holdMs / 4 + 10);
    await fireEvent(button, 'pressOut');
    jest.mocked(haptic).mockClear();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs * 2);
    });
    expect(haptic).not.toHaveBeenCalled();
  });

  it('starts over after a cancelled hold instead of resuming', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} />);
    const first = await press(holdMs - 200);
    await fireEvent(first, 'pressOut');
    await press(holdMs - 200);
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(200);
    });
    await fireEvent(first, 'pressOut');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels the pending hold when it unmounts', async () => {
    const onConfirm = jest.fn();
    const { unmount } = await render(<HoldButton onConfirm={onConfirm} />);
    await press(holdMs - 100);
    await unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs);
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('ignores the press event that follows a touch release', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} />);
    await fireEvent.press(screen.getByRole('button'));
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('HoldButton labels and progress', () => {
  it('morphs from the idle label to the holding label and back on release', async () => {
    await render(<HoldButton onConfirm={jest.fn()} />);
    expect(screen.getByText('Hold to sign')).toBeOnTheScreen();
    const button = await press(300);
    expect(screen.getByText('Keep holding')).toBeOnTheScreen();
    await fireEvent(button, 'pressOut');
    expect(screen.getByText('Hold to sign')).toBeOnTheScreen();
  });

  it('shows Signing once the hold completes and stays inert', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} />);
    const button = await press(holdMs);
    expect(screen.getByText('Signing')).toBeOnTheScreen();
    expect(button).toBeBusy();
    await fireEvent(button, 'pressOut');
    await press(holdMs);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('lets the person hold again after a confirmed hold ends in an error', async () => {
    const onConfirm = jest.fn();
    const { rerender } = await render(<HoldButton onConfirm={onConfirm} />);
    const first = await press(holdMs);
    expect(screen.getByText('Signing')).toBeOnTheScreen();
    await fireEvent(first, 'pressOut');
    await rerender(<HoldButton onConfirm={onConfirm} state="error" />);
    expect(screen.getByText('Hold to sign')).toBeOnTheScreen();
    const second = await press(holdMs);
    await fireEvent(second, 'pressOut');
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('lets the person hold again when the action ends without signing', async () => {
    const onConfirm = jest.fn();
    const { rerender } = await render(<HoldButton onConfirm={onConfirm} />);
    const first = await press(holdMs);
    await fireEvent(first, 'pressOut');
    await rerender(<HoldButton onConfirm={onConfirm} state="loading" />);
    await rerender(<HoldButton onConfirm={onConfirm} state="default" />);
    expect(screen.getByText('Hold to sign')).toBeOnTheScreen();
    const second = await press(holdMs);
    await fireEvent(second, 'pressOut');
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('accepts custom labels', async () => {
    await render(
      <HoldButton
        onConfirm={jest.fn()}
        label="Hold to revoke"
        holdingLabel="Revoking soon"
        confirmedLabel="Revoking"
      />,
    );
    expect(screen.getByText('Hold to revoke')).toBeOnTheScreen();
    await press(100);
    expect(screen.getByText('Revoking soon')).toBeOnTheScreen();
  });

  it('draws progress as a fill inside the button', async () => {
    await render(<HoldButton onConfirm={jest.fn()} state="holding" />);
    expect(screen.getByTestId('hold-progress')).toHaveStyle({ transform: [{ scaleX: 0.6 }] });
  });

  it('starts with an empty fill', async () => {
    await render(<HoldButton onConfirm={jest.fn()} />);
    expect(screen.getByTestId('hold-progress')).toHaveStyle({ transform: [{ scaleX: 0 }] });
  });
});

describe('HoldButton variants and states', () => {
  it.each(holdButtonVariants)('%s uses its action colours', async (variant) => {
    await render(<HoldButton onConfirm={jest.fn()} variant={variant} />);
    const palette = {
      primary: [theme.color.action.primary, theme.color.action['on-primary']],
      destructive: [theme.color.action.destructive, theme.color.action['on-destructive']],
    }[variant];
    expect(screen.getByRole('button')).toHaveStyle({ backgroundColor: palette[0] });
    expect(screen.getByText('Hold to sign')).toHaveStyle({ color: palette[1] });
  });

  it.each(holdButtonSizes)('%s has the matching button height', async (size) => {
    await render(<HoldButton onConfirm={jest.fn()} size={size} />);
    expect(screen.getByRole('button')).toHaveStyle({
      minHeight: theme.size[`button-${size}`],
    });
  });

  it.each(holdButtonStates)('%s keeps an accessible name', async (state) => {
    await render(<HoldButton onConfirm={jest.fn()} state={state} />);
    expect(screen.getByRole('button')).toBeOnTheScreen();
  });

  it('disabled is dimmed, announced and cannot start a hold', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} state="disabled" />);
    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
    expect(button).toHaveStyle({ opacity: theme.opacity.disabled });
    await press(holdMs * 2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('loading shows a spinner in place of the label and cannot start a hold', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} state="loading" />);
    expect(screen.getByTestId('hold-spinner', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByRole('button')).toBeBusy();
    await press(holdMs * 2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('HoldButton accessibility', () => {
  it('describes how to use the hold', async () => {
    await render(<HoldButton onConfirm={jest.fn()} />);
    expect(screen.getByRole('button')).toHaveProp(
      'accessibilityHint',
      'Press and hold for 1.2 seconds to sign.',
    );
  });

  describe('with a screen reader', () => {
    beforeEach(() => {
      mockScreenReader(true);
    });

    it('replaces the hold with a two-step confirmation', async () => {
      const onConfirm = jest.fn();
      await render(<HoldButton onConfirm={onConfirm} />);
      const button = screen.getByRole('button');
      await fireEvent.press(button);
      expect(onConfirm).not.toHaveBeenCalled();
      expect(screen.getByText('Tap again to sign')).toBeOnTheScreen();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(500);
      });
      await fireEvent.press(button);
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(haptic).toHaveBeenCalledWith('success');
    });

    it('disarms if the second step never comes', async () => {
      const onConfirm = jest.fn();
      await render(<HoldButton onConfirm={onConfirm} />);
      const button = screen.getByRole('button');
      await fireEvent.press(button);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(6000);
      });
      expect(screen.getByText('Hold to sign')).toBeOnTheScreen();
      await fireEvent.press(button);
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('explains the two steps in the hint', async () => {
      await render(<HoldButton onConfirm={jest.fn()} />);
      expect(screen.getByRole('button')).toHaveProp(
        'accessibilityHint',
        'Double tap to arm, then double tap again to sign.',
      );
    });
  });
  describe('announcements', () => {
    it('tells the user how long the second step stays open', async () => {
      const spy = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
      spy.mockClear();
      mockScreenReader(true);
      await render(<HoldButton onConfirm={jest.fn()} />);
      await fireEvent.press(screen.getByRole('button'));
      expect(spy).toHaveBeenCalledWith('Tap again to sign, within 5 seconds');
    });

    it('announces when the second step expires', async () => {
      const spy = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
      spy.mockClear();
      mockScreenReader(true);
      await render(<HoldButton onConfirm={jest.fn()} />);
      await fireEvent.press(screen.getByRole('button'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5100);
      });
      expect(spy).toHaveBeenLastCalledWith('Signing was not confirmed. Start again to sign.');
    });
  });

  describe('custom action for switch and voice control', () => {
    it('offers a Sign action even when no screen reader is running', async () => {
      await render(<HoldButton onConfirm={jest.fn()} />);
      expect(screen.getByRole('button')).toHaveProp('accessibilityActions', [
        { name: 'activate', label: 'Sign' },
      ]);
    });

    it('arms on the first action and signs on the second', async () => {
      const onConfirm = jest.fn();
      await render(<HoldButton onConfirm={onConfirm} />);
      const button = screen.getByRole('button');
      await fireEvent(button, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
      expect(onConfirm).not.toHaveBeenCalled();
      expect(screen.getByText('Tap again to sign')).toBeOnTheScreen();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(500);
      });
      await fireEvent(button, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it('does not sign when the action and a press arrive together', async () => {
      const onConfirm = jest.fn();
      mockScreenReader(true);
      await render(<HoldButton onConfirm={onConfirm} />);
      const button = screen.getByRole('button');
      await fireEvent(button, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
      await fireEvent.press(button);
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('is not offered while disabled', async () => {
      const onConfirm = jest.fn();
      await render(<HoldButton onConfirm={onConfirm} state="disabled" />);
      await fireEvent(screen.getByRole('button'), 'accessibilityAction', {
        nativeEvent: { actionName: 'activate' },
      });
      expect(onConfirm).not.toHaveBeenCalled();
    });
  });

  describe('assistive services on Android', () => {
    it('uses the two-step confirmation when an accessibility service runs', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      jest.spyOn(AccessibilityInfo, 'isAccessibilityServiceEnabled').mockResolvedValue(true);
      const onConfirm = jest.fn();
      await render(<HoldButton onConfirm={onConfirm} />);
      await fireEvent.press(screen.getByRole('button'));
      expect(screen.getByText('Tap again to sign')).toBeOnTheScreen();
    });
  });
});

describe('HoldButton kit parity', () => {
  it('draws the dot ring beside the label', async () => {
    await render(<HoldButton onConfirm={jest.fn()} />);
    expect(screen.getByTestId('hold-ring', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('washes primary lightly and destructive more heavily', async () => {
    const { rerender } = await render(<HoldButton onConfirm={jest.fn()} />);
    expect(screen.getByTestId('hold-progress')).toHaveStyle({ opacity: 0.1 });
    await rerender(<HoldButton onConfirm={jest.fn()} variant="destructive" />);
    expect(screen.getByTestId('hold-progress')).toHaveStyle({ opacity: 0.18 });
  });

  it('names its action everywhere from one verb', async () => {
    await render(<HoldButton onConfirm={jest.fn()} verb="revoke" />);
    expect(screen.getByText('Hold to revoke')).toBeOnTheScreen();
    expect(screen.getByRole('button')).toHaveProp('accessibilityActions', [
      { name: 'activate', label: 'Revoke' },
    ]);
  });

  it('taps the error haptic when it enters the error state', async () => {
    const { rerender } = await render(<HoldButton onConfirm={jest.fn()} />);
    jest.mocked(haptic).mockClear();
    await rerender(<HoldButton onConfirm={jest.fn()} state="error" />);
    expect(haptic).toHaveBeenCalledWith('error');
  });
});
