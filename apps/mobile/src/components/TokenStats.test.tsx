import { render, screen } from '@testing-library/react-native';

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
});
