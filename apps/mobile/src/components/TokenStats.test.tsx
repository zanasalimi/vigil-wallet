import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { TokenStats } from './TokenStats';

describe('TokenStats', () => {
  it('shows each stat as a labelled cell a screen reader reads in one go', async () => {
    await render(
      <TokenStats
        stats={[
          { label: '24h high', value: '$3,702.55' },
          { label: '24h low', value: '$3,598.12' },
        ]}
      />,
    );
    expect(screen.getByLabelText('24h high, $3,702.55')).toBeOnTheScreen();
    expect(screen.getByText('$3,598.12')).toBeOnTheScreen();
  });

  it('sets the name at 12.5 and the figure at 16', async () => {
    await render(<TokenStats stats={[{ label: '24h high', value: '$3,702.55' }]} />);
    expect(screen.getByText('24h high')).toHaveStyle({ fontSize: theme.typography.label.fontSize });
    expect(screen.getByText('$3,702.55')).toHaveStyle({ fontSize: theme.typography.body.fontSize });
  });
});
