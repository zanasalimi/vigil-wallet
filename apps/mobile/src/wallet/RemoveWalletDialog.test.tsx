import { fireEvent, render, screen } from '@testing-library/react-native';

import type { RemoveWalletResult, Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import { RemoveWalletDialog } from './RemoveWalletDialog';

const wallet = (kind: Wallet['kind'], name = 'Savings'): Wallet => ({
  id: walletIdOf(2),
  kind,
  name,
  address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  canSign: kind !== 'watch',
  ownsVault: false,
  accountIndex: kind === 'derived' ? 1 : null,
});

async function show(
  kind: Wallet['kind'],
  result: RemoveWalletResult = 'removed',
  balance: string | null = null,
) {
  const remove = jest.fn(() => Promise.resolve(result));
  const onClose = jest.fn();
  const onRemoved = jest.fn();
  await render(
    <RemoveWalletDialog
      visible
      wallet={wallet(kind)}
      balance={balance}
      vaultName={null}
      pendingTransfer={false}
      ops={{ remove }}
      onClose={onClose}
      onRemoved={onRemoved}
    />,
  );
  return { remove, onClose, onRemoved };
}

describe('RemoveWalletDialog', () => {
  it("asks about a derived wallet in the kit's words and removes it", async () => {
    const { remove, onRemoved } = await show('derived');
    expect(screen.getByText('Remove "Savings"?')).toBeOnTheScreen();
    expect(
      screen.getByText("Only your recovery phrase can bring it back. Vigil can't."),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Remove'));
    expect(remove).toHaveBeenCalledWith(walletIdOf(2), false);
    await screen.findByText('Remove "Savings"?');
    expect(onRemoved).toHaveBeenCalledTimes(1);
  });

  it('says what money stays behind, only when there is some', async () => {
    await show('derived', 'removed', '$320.00');
    expect(screen.getByText(/It holds \$320\.00\. That money stays there\./)).toBeOnTheScreen();
  });

  it('warns that an imported wallet is gone for good without its key and names the key in the button', async () => {
    await show('imported', 'removed', '0.2500 ETH');
    expect(
      screen.getByText(/Only its private key can bring it back\. Vigil can't\./),
    ).toBeOnTheScreen();
    expect(
      screen.getByText(
        /It holds 0\.2500 ETH\. Without its private key, that money can't be reached again\./,
      ),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Remove "Savings" and its key')).toBeOnTheScreen();
  });

  it('uses a neutral ask for a watched address', async () => {
    const { remove } = await show('watch');
    expect(screen.getByText('Stop watching "Savings"?')).toBeOnTheScreen();
    expect(
      screen.getByText('It only stops showing in Vigil. You can add the address again any time.'),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Stop watching'));
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('shows the refusal in words and stays open', async () => {
    const { onRemoved } = await show('derived', 'pending');
    await fireEvent.press(screen.getByText('Remove'));
    expect(await screen.findByText(/still pending/)).toBeOnTheScreen();
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('closes quietly when the person cancels the native password window', async () => {
    const { onClose, onRemoved } = await show('imported', 'cancelled');
    await fireEvent.press(screen.getByLabelText('Remove "Savings" and its key'));
    expect(onRemoved).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(0);
    expect(screen.queryByText(/Couldn't remove/)).toBeNull();
  });

  it('cancel closes with no removal', async () => {
    const { remove, onClose } = await show('derived');
    await fireEvent.press(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  });
});
