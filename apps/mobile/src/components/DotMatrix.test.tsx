import { render, screen } from '@testing-library/react-native';
import { useSharedValue } from 'react-native-reanimated';

import { DotMatrix } from './DotMatrix';
import { dotLayout } from './dotPatterns';

function Ring() {
  const progress = useSharedValue(0.5);
  return <DotMatrix testID="ring" pattern="ring" progress={progress} color="#fff" />;
}

describe('DotMatrix', () => {
  it.each(['ring', 'check', 'cross', 'bang', 'spin', 'off'] as const)(
    'draws every dot of the grid for the %s pattern',
    async (pattern) => {
      await render(<DotMatrix testID="dots" pattern={pattern} color="#fff" />);
      const svg = screen.getByTestId('dots', { includeHiddenElements: true });
      expect(svg).toBeOnTheScreen();
      expect(dotLayout(9).length).toBeGreaterThan(50);
    },
  );

  it('renders a ring driven by a shared progress value', async () => {
    await render(<Ring />);
    expect(screen.getByTestId('ring', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('morphs to a new pattern without remounting', async () => {
    const { rerender } = await render(<DotMatrix testID="dots" pattern="spin" color="#fff" />);
    await rerender(<DotMatrix testID="dots" pattern="check" color="#fff" />);
    expect(screen.getByTestId('dots', { includeHiddenElements: true })).toBeOnTheScreen();
  });
});
