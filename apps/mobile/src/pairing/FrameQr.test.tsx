import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { FrameQr, partIntervalMs } from './FrameQr';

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
    await render(<FrameQr parts={['vgp1:1/1:AAAA']} />);
    expect(screen.queryByTestId('frame-qr-part')).toBeNull();
    expect(screen.queryByTestId('frame-qr-next')).toBeNull();
  });

  it('cycles through the parts and says which one is showing', async () => {
    await render(<FrameQr parts={parts} />);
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
    const view = await render(<FrameQr parts={parts} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(partIntervalMs);
    });
    await view.rerender(<FrameQr parts={['vgp1:1/2:XXXX', 'vgp1:2/2:YYYY']} />);
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 1 of 2');
  });

  it('holds still and offers a button when the system asks for reduced motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await render(<FrameQr parts={parts} />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(partIntervalMs * 3);
    });
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 1 of 3');
    await fireEvent.press(screen.getByTestId('frame-qr-next'));
    expect(screen.getByTestId('frame-qr-part')).toHaveTextContent('Part 2 of 3');
  });

  it('labels each code for screen readers', async () => {
    await render(<FrameQr parts={parts} />);
    expect(screen.getByLabelText('Pairing code, part 1 of 3')).toBeTruthy();
  });
});
