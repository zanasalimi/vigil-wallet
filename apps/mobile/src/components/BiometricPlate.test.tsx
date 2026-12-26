import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { BiometricPlate, biometricPlateSizes } from './BiometricPlate';

describe('BiometricPlate', () => {
  it.each(Object.keys(biometricPlateSizes) as (keyof typeof biometricPlateSizes)[])(
    'draws the %s plate at the design size on the surface tint',
    async (size) => {
      await render(<BiometricPlate size={size} sensor="face" phase="idle" testID="plate" />);
      expect(screen.getByTestId('plate', { includeHiddenElements: true })).toHaveStyle({
        width: biometricPlateSizes[size].size,
        height: biometricPlateSizes[size].size,
        borderRadius: biometricPlateSizes[size].radius,
        backgroundColor: theme.color.background['surface-1'],
      });
    },
  );

  it('turns green when it is on', async () => {
    await render(<BiometricPlate size="page" sensor="finger" phase="on" testID="plate" />);
    expect(screen.getByTestId('plate', { includeHiddenElements: true })).toHaveStyle({
      backgroundColor: theme.color.status['safe-bg'],
    });
  });

  it('shows the scan line only while it scans', async () => {
    const { rerender } = await render(
      <BiometricPlate size="page" sensor="face" phase="idle" testID="plate" />,
    );
    expect(screen.queryByTestId('plate-scan', { includeHiddenElements: true })).toBeNull();
    await rerender(<BiometricPlate size="page" sensor="face" phase="scanning" testID="plate" />);
    expect(screen.getByTestId('plate-scan', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('is decoration for the screen reader', async () => {
    await render(<BiometricPlate size="sheet" sensor="face" phase="idle" testID="plate" />);
    expect(screen.getByTestId('plate', { includeHiddenElements: true })).toHaveProp(
      'accessibilityElementsHidden',
      true,
    );
  });
});
