import { fireEvent, render, screen } from '@testing-library/react-native';

import { AccountPill } from './AccountPill';

const address = '0x8F3a91C2d1000000000000000000000000000000';
const base = { name: 'Main', address, hint: 'Wallet menu', onPress: jest.fn() } as const;

describe('AccountPill', () => {
  it('names the wallet once, as a switch control, and says it opens a menu', async () => {
    await render(<AccountPill {...base} />);
    const pill = screen.getByRole('button', { name: 'Main, switch wallet' });
    expect(pill).toHaveProp('accessibilityHint', 'Wallet menu');
  });

  it('draws the identicon of the address beside the name', async () => {
    await render(<AccountPill {...base} />);
    expect(screen.getByTestId('identicon', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByText('Main')).toBeOnTheScreen();
  });

  it('is collapsed until the menu opens, then expanded', async () => {
    const { rerender } = await render(<AccountPill {...base} />);
    expect(screen.getByRole('button', { expanded: false })).toBeOnTheScreen();
    await rerender(<AccountPill {...base} expanded />);
    expect(screen.getByRole('button', { expanded: true })).toBeOnTheScreen();
  });

  it('opens the menu on press', async () => {
    const onPress = jest.fn();
    await render(<AccountPill {...base} onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Main, switch wallet' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws the vault icon in a circle, with no identicon, when the selection is a vault', async () => {
    await render(<AccountPill {...base} name="My vault" address={null} />);
    expect(screen.queryByTestId('identicon', { includeHiddenElements: true })).toBeNull();
    expect(
      screen.getByTestId('pill-vault-face', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'My vault, switch wallet' })).toBeOnTheScreen();
  });

  it('reads the name the wallet was given, as written', async () => {
    await render(<AccountPill {...base} name="Savings" />);
    expect(screen.getByText('Savings')).toBeOnTheScreen();
  });
});
