import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { WalletTitleChip } from './WalletTitleChip';

const address = '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F';

describe('WalletTitleChip', () => {
  it('names the wallet under a title and is not a button', async () => {
    await render(<WalletTitleChip name="Main" address={address} kind="derived" />);
    expect(screen.getByLabelText('Main')).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says watch only in words', async () => {
    await render(<WalletTitleChip name="vitalik.eth" address={address} kind="watch" />);
    expect(screen.getByLabelText('vitalik.eth, watch only')).toBeOnTheScreen();
  });

  it('sits 6 closer to the title and leaves 14 below, as the kit does', async () => {
    await render(<WalletTitleChip name="Main" address={address} kind="derived" />);
    expect(screen.getByTestId('wallet-title-chip')).toHaveStyle({
      marginTop: -theme.space['1.5'],
      marginBottom: theme.space['3.5'],
    });
  });
});
