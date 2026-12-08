import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { Badge, badgeVariants, type BadgeVariant } from './Badge';

const expected: Record<BadgeVariant, { bg: string; fg: string }> = {
  neutral: { bg: theme.color.background['surface-3'], fg: theme.color.text.secondary },
  safe: { bg: theme.color.status['safe-bg'], fg: theme.color.status.safe },
  warning: { bg: theme.color.status['warning-bg'], fg: theme.color.status.warning },
  danger: { bg: theme.color.status['danger-bg'], fg: theme.color.status.danger },
};

describe('Badge', () => {
  it.each(badgeVariants)('%s has its tint and a text label', async (variant) => {
    await render(<Badge variant={variant} label="Mainnet" />);
    expect(screen.getByTestId('badge')).toHaveStyle({ backgroundColor: expected[variant].bg });
    expect(screen.getByText('Mainnet')).toHaveStyle({ color: expected[variant].fg });
  });
});
