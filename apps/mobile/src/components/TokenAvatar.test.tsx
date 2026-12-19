import { render, screen } from '@testing-library/react-native';

const hidden = { includeHiddenElements: true } as const;

import { theme } from '../theme';
import { TokenAvatar } from './TokenAvatar';

describe('TokenAvatar', () => {
  it('draws a monogram of the first letter when there is no logo', async () => {
    await render(<TokenAvatar symbol="usdc" />);
    expect(screen.getByText('U', hidden)).toBeOnTheScreen();
    expect(screen.queryByTestId('token-avatar-logo', hidden)).toBeNull();
  });

  it('skips a revealed control token when choosing the letter', async () => {
    await render(<TokenAvatar symbol={'\u27e8U+202E\u27e9ABC'} />);
    expect(screen.getByText('A', hidden)).toBeOnTheScreen();
  });

  it('shows the logo of a listed token', async () => {
    await render(<TokenAvatar symbol="USDC" logo={{ uri: 'bundled' }} />);
    expect(screen.getByTestId('token-avatar-logo', hidden)).toBeOnTheScreen();
  });

  it('draws no badge when the token has no network logo', async () => {
    await render(<TokenAvatar symbol="ETH" />);
    expect(screen.queryByTestId('token-avatar-network', hidden)).toBeNull();
  });

  it('shows a network badge', async () => {
    await render(<TokenAvatar symbol="ETH" networkLogo={{ uri: 'bundled' }} />);
    expect(screen.getByTestId('token-avatar-network', hidden)).toBeOnTheScreen();
  });

  it('draws the kit small 32 point logo with a smaller badge', async () => {
    await render(<TokenAvatar symbol="ETH" size="sm" networkLogo={{ uri: 'bundled' }} />);
    expect(screen.getByTestId('token-avatar', hidden)).toHaveStyle({ height: 32, width: 32 });
    expect(screen.getByTestId('token-avatar-network', hidden)).toHaveStyle({ width: 14 + 2 * 2 });
  });

  it('draws the 40 point toast tile', async () => {
    await render(<TokenAvatar symbol="ETH" size="toast" />);
    expect(screen.getByTestId('token-avatar', hidden)).toHaveStyle({ height: 40, width: 40 });
  });

  it('draws the 24 point bar logo and the 56 point page logo', async () => {
    const { rerender } = await render(<TokenAvatar symbol="ETH" size="bar" />);
    expect(screen.getByTestId('token-avatar', hidden)).toHaveStyle({ height: 24, width: 24 });
    await rerender(<TokenAvatar symbol="ETH" size="hero" />);
    expect(screen.getByTestId('token-avatar', hidden)).toHaveStyle({ height: 56, width: 56 });
  });

  it('is hidden from screen readers because the row names the token', async () => {
    await render(<TokenAvatar symbol="ETH" />);
    expect(screen.getByTestId('token-avatar', hidden)).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
  });

  it('cuts the badge out in the card colour when the logo sits on a card', async () => {
    const { rerender } = await render(
      <TokenAvatar symbol="ETH" networkLogo={{ uri: 'bundled' }} />,
    );
    expect(screen.getByTestId('token-avatar-network', hidden)).toHaveStyle({
      borderColor: theme.color.background.canvas,
    });
    await rerender(<TokenAvatar symbol="ETH" surface="card" networkLogo={{ uri: 'bundled' }} />);
    expect(screen.getByTestId('token-avatar-network', hidden)).toHaveStyle({
      borderColor: theme.color.background['surface-1'],
    });
  });
});
