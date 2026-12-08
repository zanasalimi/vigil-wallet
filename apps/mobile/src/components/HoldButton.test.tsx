import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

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
    expect(haptic).not.toHaveBeenCalled();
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

  it('confirms exactly once after the full hold', async () => {
    const onConfirm = jest.fn();
    await render(<HoldButton onConfirm={onConfirm} />);
    const button = await press(holdMs);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await fireEvent(button, 'pressOut');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(holdMs * 2);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('hold-complete');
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
    expect(screen.getByTestId('hold-progress')).toHaveStyle({ width: '60%' });
  });

  it('starts with an empty fill', async () => {
    await render(<HoldButton onConfirm={jest.fn()} />);
    expect(screen.getByTestId('hold-progress')).toHaveStyle({ width: '0%' });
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
    expect(screen.getByTestId('hold-spinner')).toBeOnTheScreen();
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
      await fireEvent.press(button);
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(haptic).toHaveBeenCalledWith('hold-complete');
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
});
