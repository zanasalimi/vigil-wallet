import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { Badge, badgeVariants, type BadgeVariant } from './Badge';

const expected: Record<BadgeVariant, { bg: string; fg: string }> = {
  neutral: { bg: theme.color.background['surface-2'], fg: theme.color.text.secondary },
  safe: { bg: theme.color.status['safe-bg'], fg: theme.color.status.safe },
  warning: { bg: theme.color.status['warning-bg'], fg: theme.color.status.warning },
  danger: { bg: theme.color.status['danger-bg'], fg: theme.color.status.danger },
};

describe('Badge', () => {
  it('draws an icon before the label only when given one', async () => {
    const { rerender } = await render(<Badge variant="neutral" label="Hidden" />);
    expect(screen.queryByTestId('badge-icon', { includeHiddenElements: true })).toBeNull();
    await rerender(<Badge variant="neutral" label="Hidden" icon="eyeOff" />);
    expect(screen.getByTestId('badge-icon', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it.each(badgeVariants)('%s has its tint and a text label', async (variant) => {
    await render(<Badge variant={variant} label="Mainnet" />);
    expect(screen.getByTestId('badge')).toHaveStyle({ backgroundColor: expected[variant].bg });
    expect(screen.getByText('Mainnet')).toHaveStyle({ color: expected[variant].fg });
  });

  it('is the kit pill: 26 high with a fully round end', async () => {
    await render(<Badge variant="neutral" label="Test mode" />);
    expect(screen.getByTestId('badge')).toHaveStyle({
      height: 26,
      borderRadius: theme.radius.full,
    });
  });
});
