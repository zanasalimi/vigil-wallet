import { fireEvent, render, screen } from '@testing-library/react-native';

import { AccountPill } from './AccountPill';

const address = '0x8F3a91C2d1000000000000000000000000000000';
const base = { name: 'Main', address, hint: 'Account menu', onPress: jest.fn() } as const;

describe('AccountPill', () => {
  it('names the account once, for screen readers, and says it opens a menu', async () => {
    await render(<AccountPill {...base} />);
    const pill = screen.getByRole('button', { name: 'Main' });
    expect(pill).toHaveProp('accessibilityHint', 'Account menu');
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
    await fireEvent.press(screen.getByRole('button', { name: 'Main' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
