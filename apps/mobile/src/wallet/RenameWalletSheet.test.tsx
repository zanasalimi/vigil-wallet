import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Keyboard } from 'react-native';

import type { CheckWalletNameResult, RenameWalletResult, Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import { renameCopy } from '../copy/addWallet';
import type { WalletOps } from './addWallet';
import { RenameWalletSheet } from './RenameWalletSheet';
import { nameCheckDelayMs } from './useWalletName';

const wallet: Wallet = {
  id: walletIdOf(2),
  kind: 'derived',
  name: 'Savings',
  address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  canSign: true,
  ownsVault: false,
  accountIndex: 1,
};

function ops(overrides: Partial<WalletOps> = {}): WalletOps {
  return {
    checkName: jest.fn((name: string): Promise<CheckWalletNameResult> =>
      Promise.resolve({ status: 'ok', name: name.trim() }),
    ),
    rename: jest.fn((): Promise<RenameWalletResult> => Promise.resolve({ status: 'renamed' })),
    ...overrides,
  } as WalletOps;
}

async function show(walletOps: WalletOps = ops()) {
  const onClose = jest.fn();
  const onRenamed = jest.fn();
  await render(
    <RenameWalletSheet
      visible
      wallet={wallet}
      ops={walletOps}
      onClose={onClose}
      onRenamed={onRenamed}
    />,
  );
  return { onClose, onRenamed, walletOps };
}

const pause = () =>
  act(() => {
    jest.advanceTimersByTime(nameCheckDelayMs + 10);
  });

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('RenameWalletSheet', () => {
  it('closes the keyboard when the name is saved', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await show();
    await fireEvent.changeText(screen.getByTestId('wallet-name'), 'Rainy day');
    await pause();
    await fireEvent.press(screen.getByTestId('rename-save'));
    expect(dismiss).toHaveBeenCalled();
    dismiss.mockRestore();
  });

  it('starts on the current name with Save off and says why', async () => {
    await show();
    expect(screen.getByDisplayValue('Savings')).toBeOnTheScreen();
    expect(screen.getByTestId('rename-save')).toBeDisabled();
    expect(screen.getByText(renameCopy.unchanged)).toBeOnTheScreen();
  });

  it("asks the signer with the wallet's own id, so its own name is not a duplicate", async () => {
    const { walletOps } = await show();
    await fireEvent.changeText(screen.getByTestId('wallet-name'), 'Rainy day');
    await pause();
    expect(walletOps.checkName).toHaveBeenCalledWith('Rainy day', wallet.id);
  });

  it('saves the checked name and reports it', async () => {
    const { onRenamed, walletOps } = await show();
    await fireEvent.changeText(screen.getByTestId('wallet-name'), ' Rainy day ');
    await pause();
    await fireEvent.press(screen.getByTestId('rename-save'));
    expect(walletOps.rename).toHaveBeenCalledWith(wallet.id, 'Rainy day');
    expect(onRenamed).toHaveBeenCalledWith('Rainy day');
  });

  it("shows the signer's refusal and keeps Save off", async () => {
    const walletOps = ops({
      checkName: jest.fn(() => Promise.resolve({ status: 'name_too_long' } as const)),
    });
    await show(walletOps);
    await fireEvent.changeText(screen.getByTestId('wallet-name'), 'x'.repeat(30));
    await pause();
    expect(screen.getByText('That name is too long. Use up to 24 characters.')).toBeOnTheScreen();
    expect(screen.getByTestId('rename-save')).toBeDisabled();
  });

  it('shows a failed save inline and closes on a locked signer', async () => {
    const failing = ops({ rename: jest.fn(() => Promise.resolve({ status: 'failed' } as const)) });
    await show(failing);
    await fireEvent.changeText(screen.getByTestId('wallet-name'), 'Rainy day');
    await pause();
    await fireEvent.press(screen.getByTestId('rename-save'));
    expect(await screen.findByText(renameCopy.failed)).toBeOnTheScreen();
  });

  it('closes without a word when locked', async () => {
    const locked = ops({ rename: jest.fn(() => Promise.resolve({ status: 'locked' } as const)) });
    const { onClose } = await show(locked);
    await fireEvent.changeText(screen.getByTestId('wallet-name'), 'Rainy day');
    await pause();
    await fireEvent.press(screen.getByTestId('rename-save'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancels with no action', async () => {
    const { onClose, walletOps } = await show();
    await fireEvent.press(screen.getByTestId('rename-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(walletOps.rename).not.toHaveBeenCalled();
  });
});
