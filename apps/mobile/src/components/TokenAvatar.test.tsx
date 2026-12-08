import { render, screen } from '@testing-library/react-native';

const hidden = { includeHiddenElements: true } as const;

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

  it('shows a network badge', async () => {
    await render(<TokenAvatar symbol="ETH" network="Base" />);
    expect(screen.getByTestId('token-avatar-network', hidden)).toBeOnTheScreen();
  });

  it('is hidden from screen readers because the row names the token', async () => {
    await render(<TokenAvatar symbol="ETH" />);
    expect(screen.getByTestId('token-avatar', hidden)).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
  });
});
