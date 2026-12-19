import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { IconPlate, iconPlateTones, type IconPlateTone } from './IconPlate';

const background: Record<IconPlateTone, string> = {
  neutral: theme.color.background['surface-1'],
  safe: theme.color.status['safe-bg'],
  warning: theme.color.status['warning-bg'],
  danger: theme.color.status['danger-bg'],
};

describe('IconPlate', () => {
  it.each(iconPlateTones)('%s draws the plate in its tint', async (tone) => {
    await render(<IconPlate icon="lock" tone={tone} testID="plate" />);
    expect(screen.getByTestId('plate', { includeHiddenElements: true })).toHaveStyle({
      backgroundColor: background[tone],
      width: theme.size['icon-plate'],
      borderRadius: theme.radius.plate,
    });
  });

  it("strikes the icon through with a slash that leans like the kit's, only when crossed", async () => {
    const { rerender } = await render(<IconPlate icon="camera" testID="plate" />);
    expect(screen.queryByTestId('icon-plate-slash', { includeHiddenElements: true })).toBeNull();
    await rerender(<IconPlate icon="camera" crossed testID="plate" />);
    const halo = screen.getByTestId('icon-plate-slash', { includeHiddenElements: true });
    expect(halo).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
      transform: [{ rotate: '-45deg' }],
    });
  });

  it('is hidden from the screen reader because the words beside it carry the meaning', async () => {
    await render(<IconPlate icon="lock" testID="plate" />);
    expect(screen.getByTestId('plate', { includeHiddenElements: true })).toHaveProp(
      'accessibilityElementsHidden',
      true,
    );
  });
});
