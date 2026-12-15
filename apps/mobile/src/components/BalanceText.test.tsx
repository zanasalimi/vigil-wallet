import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { BalanceText } from './BalanceText';

describe('BalanceText', () => {
  it('reads the whole amount as one header', async () => {
    await render(<BalanceText text="$12,480.32" />);
    expect(screen.getByRole('header', { name: '$12,480.32' })).toBeOnTheScreen();
  });

  it('sets the cents smaller and quieter than the whole amount', async () => {
    await render(<BalanceText text="$12,480.32" />);
    expect(screen.getByText('.32')).toHaveStyle({
      fontSize: theme.typography['title-1'].fontSize,
      color: theme.color.text.tertiary,
    });
    expect(screen.getByText('$')).toHaveStyle({ color: theme.color.text.secondary });
  });

  it('keeps the thousands separators the formatter wrote', async () => {
    await render(<BalanceText text="$1,204,991.60" />);
    expect(screen.getByRole('header')).toHaveTextContent('$1,204,991.60');
  });

  it('shows a plain message without splitting it', async () => {
    await render(<BalanceText text="Price unavailable" />);
    expect(screen.getByRole('header')).toHaveTextContent('Price unavailable');
  });
});

describe('BalanceText figures', () => {
  it('sets tabular figures so a changing balance does not shimmy', async () => {
    await render(<BalanceText text="$12,480.32" />);
    expect(screen.getByRole('header')).toHaveStyle({ fontVariant: ['tabular-nums'] });
  });

  it('rolls its digits when animated and still reads the whole amount', async () => {
    await render(<BalanceText text="$12,480.32" animated />);
    expect(screen.getByRole('header', { name: '$12,480.32' })).toBeOnTheScreen();
    expect(screen.getByTestId('odometer')).toBeOnTheScreen();
  });
});
