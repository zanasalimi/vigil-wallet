import { fireEvent, render, screen } from '@testing-library/react-native';

import type { Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import { chooseCopy } from '../copy/addWallet';
import { ChooseWalletSheet, type ChooseWalletSheetProps } from './ChooseWalletSheet';

const wallet = (serial: number, overrides: Partial<Wallet> = {}): Wallet => ({
  id: walletIdOf(serial),
  kind: 'derived',
  name: `Wallet ${String(serial)}`,
  address: `0x${String(serial).repeat(40)}`,
  canSign: true,
  ownsVault: false,
  accountIndex: serial - 1,
  ...overrides,
});
const watch = wallet(3, { kind: 'watch', canSign: false, name: 'vitalik.eth' });

function setup(overrides: Partial<ChooseWalletSheetProps> = {}): ChooseWalletSheetProps {
  return {
    visible: true,
    variant: 'send',
    wallets: [wallet(1), wallet(2), watch],
    lastSigning: walletIdOf(2),
    limit: 8,
    keysExhausted: false,
    amountOf: () => ({ kind: 'ready', text: '$1.00' }),
    onPick: jest.fn(),
    onClose: jest.fn(),
    onAddWallet: jest.fn(),
    onChooseRemove: jest.fn(),
    ...overrides,
  };
}

describe('ChooseWalletSheet', () => {
  it('titles each flow in its own words and lists only who can be used', async () => {
    await render(<ChooseWalletSheet {...setup()} />);
    expect(screen.getByText(chooseCopy.titles.send)).toBeOnTheScreen();
    expect(screen.getByText('Wallet 1')).toBeOnTheScreen();
    expect(screen.getByText('Wallet 2')).toBeOnTheScreen();
    expect(screen.queryByText('vitalik.eth')).toBeNull();
    expect(screen.getByText(chooseCopy.notes.watch)).toBeOnTheScreen();
  });

  it('picks a wallet', async () => {
    const props = setup();
    await render(<ChooseWalletSheet {...props} />);
    await fireEvent.press(screen.getByText('Wallet 1'));
    expect(props.onPick).toHaveBeenCalledWith(wallet(1));
  });

  it('cancel closes with no pick', async () => {
    const props = setup();
    await render(<ChooseWalletSheet {...props} />);
    await fireEvent.press(screen.getByText(chooseCopy.cancel));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onPick).not.toHaveBeenCalled();
  });

  it('marks the wallet that last signed, except when removing', async () => {
    await render(<ChooseWalletSheet {...setup()} />);
    expect(screen.getByTestId('choose-row-2').props['accessibilityLabel']).toMatch(/selected/);
    await screen.unmount();
    await render(<ChooseWalletSheet {...setup({ variant: 'remove' })} />);
    expect(screen.getByTestId('choose-row-2').props['accessibilityLabel']).not.toMatch(/selected/);
    expect(screen.getByText(chooseCopy.removeLine)).toBeOnTheScreen();
  });

  describe('owner with no free wallet', () => {
    const owners = [wallet(1, { ownsVault: true }), wallet(2, { ownsVault: true })];

    it('offers to add a wallet when there is room', async () => {
      const props = setup({ variant: 'owner', wallets: owners });
      await render(<ChooseWalletSheet {...props} />);
      expect(screen.getByText(chooseCopy.empty.title)).toBeOnTheScreen();
      expect(screen.getByText(chooseCopy.empty.room)).toBeOnTheScreen();
      await fireEvent.press(screen.getByText(chooseCopy.empty.add));
      expect(props.onAddWallet).toHaveBeenCalledTimes(1);
    });

    it('offers to remove one when the list is full', async () => {
      const props = setup({ variant: 'owner', wallets: owners, limit: 2 });
      await render(<ChooseWalletSheet {...props} />);
      expect(screen.getByText(chooseCopy.empty.full(2))).toBeOnTheScreen();
      await fireEvent.press(screen.getByText(chooseCopy.empty.chooseRemove));
      expect(props.onChooseRemove).toHaveBeenCalledTimes(1);
    });

    it('only says so when the phrase has no keys left', async () => {
      await render(
        <ChooseWalletSheet
          {...setup({ variant: 'owner', wallets: owners, keysExhausted: true })}
        />,
      );
      expect(screen.getByText(chooseCopy.empty.exhausted)).toBeOnTheScreen();
      expect(screen.queryByText(chooseCopy.empty.add)).toBeNull();
    });
  });
});
