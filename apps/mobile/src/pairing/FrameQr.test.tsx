import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { setReduceMotion } from '../motion/reduceMotion';
import { theme } from '../theme';
import { FrameQr, partIntervalMs } from './FrameQr';

const noop = () => undefined;

const parts = ['vgp1:1/3:AAAA', 'vgp1:2/3:BBBB', 'vgp1:3/3:CCCC'];

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('FrameQr', () => {
  it('shows one code with no part counter for a frame in one part', async () => {
    await render(<FrameQr parts={['vgp1:1/1:AAAA']} onShare={noop} />);
    expect(screen.queryByTestId('frame-qr-part')).toBeNull();
    expect(screen.queryByTestId('frame-qr-next')).toBeNull();
  });

  it('cycles through the parts and says which one is showing', async () => {
    await render(<FrameQr parts={parts} onShare={noop} />);
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 1 of 3');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(partIntervalMs);
    });
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 2 of 3');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(partIntervalMs * 2);
    });
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 1 of 3');
  });

  it('starts over when the frame changes', async () => {
    const view = await render(<FrameQr parts={parts} onShare={noop} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(partIntervalMs);
    });
    await view.rerender(<FrameQr parts={['vgp1:1/2:XXXX', 'vgp1:2/2:YYYY']} onShare={noop} />);
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 1 of 2');
  });

  it('holds still and offers a button when the system asks for reduced motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await render(<FrameQr parts={parts} onShare={noop} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(partIntervalMs * 3);
    });
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 1 of 3');
    await fireEvent.press(screen.getByTestId('frame-qr-next'));
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 2 of 3');
  });

  it('can be paused and resumed, and steps by hand while it moves', async () => {
    await render(<FrameQr parts={parts} onShare={noop} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Pause' }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(partIntervalMs * 3);
    });
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 1 of 3');
    await fireEvent.press(screen.getByTestId('frame-qr-next'));
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 2 of 3');
    await fireEvent.press(screen.getByRole('button', { name: 'Resume' }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(partIntervalMs);
    });
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 3 of 3');
  });

  it('offers the parts as text to share, for a reader who cannot scan', async () => {
    const onShare = jest.fn();
    await render(<FrameQr parts={parts} onShare={onShare} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Share as text' }));
    expect(onShare).toHaveBeenCalledWith(parts.join('\n'));
  });

  it('centres the share button under the code', async () => {
    await render(<FrameQr parts={parts} onShare={noop} />);
    expect(screen.getByTestId('frame-qr-share-row')).toHaveStyle({ alignSelf: 'center' });
  });

  it('shows no pause control when reduced motion already holds the code still', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    await render(<FrameQr parts={parts} onShare={noop} />);
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.getByTestId('frame-qr-next')).toBeOnTheScreen();
    await act(() => {
      setReduceMotion(false);
    });
  });

  it('labels each code for screen readers', async () => {
    await render(<FrameQr parts={parts} onShare={noop} />);
    expect(screen.getByLabelText('Pairing code, part 1 of 3')).toBeTruthy();
  });

  it('has no share button when nothing is given to share with', async () => {
    await render(<FrameQr parts={parts} />);
    expect(screen.queryByTestId('frame-qr-share')).toBeNull();
  });

  it('dims the code once it can no longer be used', async () => {
    await render(<FrameQr parts={parts} dimmed />);
    const style = StyleSheet.flatten(screen.getByTestId('frame-qr').props['style']) as {
      opacity: number;
    };
    expect(style.opacity).toBe(theme.opacity.disabled);
  });
});
