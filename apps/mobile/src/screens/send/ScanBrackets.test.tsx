import { render, screen } from '@testing-library/react-native';

import { theme } from '../../theme';
import { ScanBrackets, bracketTarget, scanBracketStates } from './ScanBrackets';

describe('ScanBrackets', () => {
  it('draws four corners in a 240 frame', async () => {
    await render(<ScanBrackets state="looking" />);
    expect(screen.getAllByTestId('scan-corner')).toHaveLength(4);
    expect(screen.getByTestId('scan-frame')).toHaveStyle({
      width: theme.size['scan-frame'],
      height: theme.size['scan-frame'],
    });
  });

  it.each([
    ['looking', theme.color.text.primary],
    ['found', theme.color.status.safe],
    ['unusable', theme.color.status.warning],
  ] as const)('is %s in its own colour', async (state, colour) => {
    await render(<ScanBrackets state={state} />);
    for (const corner of screen.getAllByTestId('scan-corner')) {
      expect(corner).toHaveStyle({ borderColor: colour });
    }
  });

  it('sweeps a line only while looking', async () => {
    const view = await render(<ScanBrackets state="looking" />);
    expect(screen.getByTestId('scan-line')).toBeOnTheScreen();
    await view.rerender(<ScanBrackets state="found" />);
    expect(screen.queryByTestId('scan-line')).toBeNull();
  });

  it('names every state', () => {
    expect(scanBracketStates).toEqual(['looking', 'found', 'unusable']);
  });
});

describe('bracketTarget', () => {
  const frame = { x: 75, y: 300, width: 240, height: 240 };

  it('moves the centre onto the code and scales to its size', () => {
    expect(bracketTarget({ x: 100, y: 200, width: 120, height: 100 }, frame)).toEqual({
      dx: 100 + 60 - (75 + 120),
      dy: 200 + 50 - (300 + 120),
      scale: 0.5,
    });
  });

  it.each([
    ['empty', { x: 10, y: 10, width: 0, height: 0 }],
    ['a speck', { x: 10, y: 10, width: 20, height: 20 }],
    ['the whole screen', { x: 0, y: 0, width: 600, height: 800 }],
    ['not a number', { x: 10, y: 10, width: Number.NaN, height: Number.NaN }],
  ] as const)('stays in the frame for bounds that are %s', (_name, bounds) => {
    expect(bracketTarget(bounds, frame)).toBeNull();
  });
});
