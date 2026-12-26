import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { PriceDelta } from './PriceDelta';

describe('PriceDelta', () => {
  it('shows the size of the move and the span, and says the direction in words', async () => {
    await render(
      <PriceDelta text="$75.80 (2.10%)" negative={false} when="today" label="Up $75.80 today" />,
    );
    expect(screen.getByLabelText('Up $75.80 today')).toBeOnTheScreen();
    expect(screen.getByText('$75.80 (2.10%)')).toHaveStyle({ color: theme.color.status.safe });
    expect(screen.getByText('today')).toBeOnTheScreen();
  });

  it('draws a fall in the danger colour', async () => {
    await render(<PriceDelta text="$3.00 (1.00%)" negative when="past week" label="Down" />);
    expect(screen.getByText('$3.00 (1.00%)')).toHaveStyle({ color: theme.color.status.danger });
  });

  it('drops the span while a finger is on the chart', async () => {
    await render(<PriceDelta text="$1.00 (1.00%)" negative={false} when="" label="Up" />);
    expect(screen.queryByText('today')).toBeNull();
  });
});
