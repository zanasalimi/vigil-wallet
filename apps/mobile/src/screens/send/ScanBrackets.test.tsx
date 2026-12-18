import { render, screen } from '@testing-library/react-native';

import { theme } from '../../theme';
import { ScanBrackets, scanBracketStates } from './ScanBrackets';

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
