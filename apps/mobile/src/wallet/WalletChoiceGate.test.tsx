import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import type { Wallet, WalletId } from '../../modules/signer';
import { testServices } from '../../test/fakes/services';
import { walletIdOf } from '../../test/fakes/wallets';
import { chooseCopy } from '../copy/addWallet';
import { WalletProvider } from './context';
import type { WalletsState } from './useWallets';
import { WalletChoiceGate } from './WalletChoiceGate';

let mockState: WalletsState = { status: 'loading' };
jest.mock('./useWallets', () => ({
  ...jest.requireActual<typeof import('./useWallets')>('./useWallets'),
  useWallets: () => ({ state: mockState, dropped: [], refresh: () => undefined }),
}));

const wallet = (serial: number, overrides: Partial<Wallet> = {}): Wallet => ({
  id: walletIdOf(serial),
  kind: 'derived',
  name: `Wallet ${String(serial)}`,
  address: `0x${String(serial).repeat(40)}`,
  canSign: true,
  ownsVault: false,
  accountIndex: serial,
  ...overrides,
});
const ready = (wallets: Wallet[], limit = 8): WalletsState => ({
  status: 'ready',
  wallets,
  limit,
  keysExhausted: false,
  discoveryPending: false,
  backupStale: false,
  unlisted: 0,
});

function mount(
  variant: 'owner' | 'payer' | 'send' | 'connect',
  extra: { needed?: boolean; onCancel?: () => void; onOpenWallet?: (id: WalletId) => void } = {},
) {
  return render(
    <WalletProvider services={testServices()}>
      <WalletChoiceGate
        variant={variant}
        onCancel={extra.onCancel ?? jest.fn()}
        onOpenWallet={extra.onOpenWallet ?? jest.fn()}
        {...(extra.needed === undefined ? {} : { needed: extra.needed })}
      >
        {(id) => <Text testID="flow">{id === null ? 'unchosen' : `wallet ${String(id)}`}</Text>}
      </WalletChoiceGate>
    </WalletProvider>,
  );
}

describe('WalletChoiceGate', () => {
  it('runs the flow at once, with no wallet, when no choice is needed', async () => {
    mockState = ready([wallet(1), wallet(2)]);
    await mount('send', { needed: false });
    expect(screen.getByTestId('flow')).toHaveTextContent('unchosen');
  });

  it('uses the only wallet that fits without asking', async () => {
    mockState = ready([wallet(1), wallet(2, { kind: 'watch', canSign: false })]);
    await mount('send');
    expect(screen.getByTestId('flow')).toHaveTextContent('wallet 1');
    expect(screen.queryByTestId('choose-wallet-sheet')).toBeNull();
  });

  it('asks which wallet when several fit, and runs the flow with the one picked', async () => {
    mockState = ready([wallet(1), wallet(2)]);
    await mount('payer');
    expect(screen.queryByTestId('flow')).toBeNull();
    expect(screen.getByText(chooseCopy.titles.payer)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('choose-row-2'));
    expect(screen.getByTestId('flow')).toHaveTextContent('wallet 2');
  });

  it('leaves the flow when the sheet is cancelled', async () => {
    mockState = ready([wallet(1), wallet(2)]);
    const onCancel = jest.fn();
    await mount('send', { onCancel });
    await fireEvent.press(screen.getByText(chooseCopy.cancel));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('offers to add a wallet when every wallet from the phrase already owns a vault', async () => {
    mockState = ready([wallet(1, { ownsVault: true })]);
    await mount('owner');
    expect(screen.getByText(chooseCopy.empty.title)).toBeOnTheScreen();
    expect(screen.getByTestId('choose-add')).toBeOnTheScreen();
  });

  it('offers to make room instead when the list is full, and opens the wallet picked to remove', async () => {
    const onOpenWallet = jest.fn();
    mockState = ready([wallet(1, { ownsVault: true }), wallet(2, { ownsVault: true })], 2);
    await mount('owner', { onOpenWallet });
    expect(screen.queryByTestId('choose-add')).toBeNull();
    await fireEvent.press(screen.getByTestId('choose-remove'));
    expect(await screen.findByText(chooseCopy.titles.remove)).toBeOnTheScreen();
  });

  it('shows nothing while the wallets load', async () => {
    mockState = { status: 'loading' };
    await mount('send');
    expect(screen.queryByTestId('flow')).toBeNull();
    expect(screen.queryByTestId('choose-wallet-sheet')).toBeNull();
  });
});
