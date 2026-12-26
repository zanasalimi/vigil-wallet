import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { theme } from '../theme';
import { haptic } from './haptics';
import { SlideToConfirm, slideStates, slideVariants } from './SlideToConfirm';

jest.mock('./haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(haptic).mockClear();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const baseProps = { label: 'Slide to send', verb: 'send', doneLabel: 'Sent' } as const;

describe('SlideToConfirm layout', () => {
  it('is a 64 point track with a 56 point knob', async () => {
    await render(<SlideToConfirm {...baseProps} onConfirm={jest.fn()} />);
    expect(screen.getByTestId('slide')).toHaveStyle({ height: 64, borderRadius: 32 });
    expect(screen.getByTestId('slide-knob')).toHaveStyle({
      width: 56,
      height: 56,
      borderRadius: 28,
    });
  });

  it('shows the label at rest', async () => {
    await render(<SlideToConfirm {...baseProps} onConfirm={jest.fn()} />);
    expect(screen.getByText('Slide to send')).toBeOnTheScreen();
  });
});

describe('SlideToConfirm variants and states', () => {
  it.each(slideVariants)('%s draws its knob colour', async (variant) => {
    await render(<SlideToConfirm {...baseProps} variant={variant} onConfirm={jest.fn()} />);
    expect(screen.getByTestId('slide-knob')).toHaveStyle({
      backgroundColor:
        variant === 'primary' ? theme.color.action.primary : theme.color.action.destructive,
    });
  });

  it.each(slideStates)('renders the %s state', async (state) => {
    await render(<SlideToConfirm {...baseProps} state={state} onConfirm={jest.fn()} />);
    expect(screen.getByTestId('slide')).toBeOnTheScreen();
  });

  it('disabled is dimmed and announced as disabled', async () => {
    await render(<SlideToConfirm {...baseProps} state="disabled" onConfirm={jest.fn()} />);
    expect(screen.getByTestId('slide')).toHaveStyle({ opacity: theme.opacity.disabled });
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('loading shows a spinner in the knob and is busy', async () => {
    await render(<SlideToConfirm {...baseProps} state="loading" onConfirm={jest.fn()} />);
    expect(screen.getByTestId('slide-spinner', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByRole('button')).toBeBusy();
  });

  it('done shows the confirmed word in the safe colour and a green knob', async () => {
    await render(<SlideToConfirm {...baseProps} state="done" onConfirm={jest.fn()} />);
    expect(screen.getByText('Sent')).toHaveStyle({ color: theme.color.status.safe });
    expect(screen.getByTestId('slide-knob')).toHaveStyle({
      backgroundColor: theme.color.action.confirm,
    });
  });
});

describe('SlideToConfirm without a drag', () => {
  it('arms on the first action and confirms on the second, with a success haptic', async () => {
    const onConfirm = jest.fn();
    await render(<SlideToConfirm {...baseProps} onConfirm={onConfirm} />);
    const slide = screen.getByRole('button');
    await fireEvent(slide, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText('Tap again to send')).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    await fireEvent(slide, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith('success');
  });

  it('forgets the arming after five seconds', async () => {
    const onConfirm = jest.fn();
    await render(<SlideToConfirm {...baseProps} onConfirm={onConfirm} />);
    const slide = screen.getByRole('button');
    await fireEvent(slide, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5001);
    });
    await fireEvent(slide, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('ignores activation while disabled', async () => {
    const onConfirm = jest.fn();
    await render(<SlideToConfirm {...baseProps} state="disabled" onConfirm={onConfirm} />);
    await fireEvent(screen.getByRole('button'), 'accessibilityAction', {
      nativeEvent: { actionName: 'activate' },
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
