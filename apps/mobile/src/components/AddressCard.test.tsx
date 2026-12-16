import { fireEvent, render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { AddressCard } from './AddressCard';

const address = '0x2b7E4c91aD03F5e8b6C1d9A47e0F3B8c5D2a61E9';

describe('AddressCard', () => {
  it('shows the short address, the note under it and an identicon', async () => {
    await render(
      <AddressCard
        address={address}
        note="Same address on every network"
        copyLabel="Copy address"
        onCopy={jest.fn()}
      />,
    );
    expect(screen.getByText('0x2b7E…61E9')).toBeOnTheScreen();
    expect(screen.getByText('Same address on every network')).toBeOnTheScreen();
    expect(screen.getByTestId('identicon', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('is read as one line with the whole address, not the shortened one', async () => {
    await render(
      <AddressCard address={address} note="Note" copyLabel="Copy address" onCopy={jest.fn()} />,
    );
    expect(screen.getByLabelText(`Address ${address}. Note`)).toBeOnTheScreen();
  });

  it('copies from a small round button with its own name', async () => {
    const onCopy = jest.fn();
    await render(
      <AddressCard address={address} note="Note" copyLabel="Copy address" onCopy={onCopy} />,
    );
    const button = screen.getByRole('button', { name: 'Copy address' });
    expect(button).toHaveStyle({ width: 36, height: 36 });
    await fireEvent.press(button);
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it('sits on a surface card', async () => {
    await render(
      <AddressCard address={address} note="Note" copyLabel="Copy address" onCopy={jest.fn()} />,
    );
    expect(screen.getByTestId('address-card')).toHaveStyle({
      backgroundColor: theme.color.background['surface-1'],
      borderRadius: theme.radius.tile,
    });
  });
});
