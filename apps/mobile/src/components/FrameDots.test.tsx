import { render, screen } from '@testing-library/react-native';

import { FrameDots, frameDotModes } from './FrameDots';

describe('FrameDots', () => {
  it.each(frameDotModes)('%s draws one bar per part', async (mode) => {
    await render(<FrameDots total={3} mode={mode} value={1} label="Part 2 of 3" />);
    const bars = screen.getByTestId('frame-dots').children;
    expect(bars).toHaveLength(3);
  });

  it('speaks the part on screen, one-based', async () => {
    await render(<FrameDots total={3} mode="showing" value={0} label="Part 1 of 3" />);
    expect(screen.getByTestId('frame-dots')).toHaveAccessibilityValue({ min: 0, max: 3, now: 1 });
    expect(screen.getByLabelText('Part 1 of 3')).toBeOnTheScreen();
  });

  it('speaks how many parts were read', async () => {
    await render(<FrameDots total={3} mode="collected" value={2} label="Got 2 of 3 parts" />);
    expect(screen.getByTestId('frame-dots')).toHaveAccessibilityValue({ min: 0, max: 3, now: 2 });
  });
});
