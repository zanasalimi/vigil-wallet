import { render, screen } from '@testing-library/react-native';

import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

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

  it('never pulls itself above its own box, where a scroll view would clip it, and leaves 14 below', async () => {
    await render(<WalletTitleChip name="Main" address={address} kind="derived" />);
    const style = StyleSheet.flatten(
      screen.getByTestId('wallet-title-chip').props['style'] as StyleProp<ViewStyle>,
    );
    expect(style?.marginTop ?? 0).toBeGreaterThanOrEqual(0);
    expect(style?.marginBottom).toBe(theme.space['3.5']);
  });
});
