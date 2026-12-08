import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { RiskBadge, riskLevels, type RiskLevel } from './RiskBadge';

const names: Record<RiskLevel, string> = {
  low: 'No warnings',
  caution: 'Check first',
  high: 'Blocked',
};

const colors: Record<RiskLevel, string> = {
  low: theme.color.status['safe-bg'],
  caution: theme.color.status['warning-bg'],
  high: theme.color.status['danger-bg'],
};

describe('RiskBadge', () => {
  it.each(riskLevels)('%s says its level in words and a glyph, not colour alone', async (level) => {
    await render(<RiskBadge level={level} />);
    expect(screen.getByText(names[level])).toBeOnTheScreen();
    expect(screen.getByLabelText(`Risk: ${names[level]}`)).toBeOnTheScreen();
    expect(screen.getByTestId('risk-badge')).toHaveStyle({ backgroundColor: colors[level] });
  });

  it('accepts a custom label for the same level', async () => {
    await render(<RiskBadge level="caution" label="Unconfirmed" />);
    expect(screen.getByLabelText('Risk: Unconfirmed')).toBeOnTheScreen();
  });
});
