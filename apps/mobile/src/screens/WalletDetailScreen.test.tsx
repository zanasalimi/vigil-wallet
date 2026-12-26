import { fireEvent, render, screen } from '@testing-library/react-native';

import type { Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import { detailCopy, removeCopy } from '../copy/addWallet';
import { WalletDetailScreen, type WalletDetailScreenProps } from './WalletDetailScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const wallet = (kind: Wallet['kind'], overrides: Partial<Wallet> = {}): Wallet => ({
  id: walletIdOf(2),
  kind,
  name: 'Savings',
  address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  canSign: kind !== 'watch',
  ownsVault: false,
  accountIndex: kind === 'derived' ? 1 : null,
  ...overrides,
});

function setup(overrides: Partial<WalletDetailScreenProps> = {}): WalletDetailScreenProps {
  return {
    wallet: wallet('derived'),
    wallets: [wallet('derived', { id: walletIdOf(1), name: 'Main' }), wallet('derived')],
    vaultName: null,
    apps: 0,
    onBack: jest.fn(),
    onCopy: jest.fn(),
    onReceive: jest.fn(),
    onRename: jest.fn(),
    onRemove: jest.fn(),
    onApps: jest.fn(),
    ...overrides,
  };
}

describe('WalletDetailScreen', () => {
  it('reads the header as one group: name, kind, wallet details', async () => {
    await render(<WalletDetailScreen {...setup({ wallet: wallet('imported') })} />);
    expect(screen.getByLabelText('Savings, imported, wallet details')).toBeOnTheScreen();
  });

  it('shows the full address in groups, Copy and Receive for a wallet that signs', async () => {
    const props = setup();
    await render(<WalletDetailScreen {...props} />);
    expect(screen.getByTestId('detail-address')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('detail-copy'));
    expect(props.onCopy).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText(detailCopy.receive));
    expect(props.onReceive).toHaveBeenCalledTimes(1);
  });

  it('has no Receive and no Connected apps row for a watched address', async () => {
    await render(<WalletDetailScreen {...setup({ wallet: wallet('watch') })} />);
    expect(screen.queryByText(detailCopy.receive)).toBeNull();
    expect(screen.queryByText(detailCopy.rows.apps)).toBeNull();
    expect(screen.getByTestId('detail-watch-note')).toBeOnTheScreen();
    expect(screen.getByText(detailCopy.watchNote.message)).toBeOnTheScreen();
    expect(screen.getByTestId('detail-type')).toBeOnTheScreen();
  });

  it('warns that an imported wallet is not covered by the recovery phrase', async () => {
    await render(<WalletDetailScreen {...setup({ wallet: wallet('imported') })} />);
    expect(screen.getByText(detailCopy.importedNote.title)).toBeOnTheScreen();
    expect(screen.getByText(detailCopy.type.imported)).toBeOnTheScreen();
  });

  it('rows: name opens the rename sheet, apps open the connected apps', async () => {
    const props = setup({ apps: 2 });
    await render(<WalletDetailScreen {...props} />);
    expect(screen.getByText('2 apps')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(detailCopy.rows.name));
    expect(props.onRename).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText(detailCopy.rows.apps));
    expect(props.onApps).toHaveBeenCalledTimes(1);
  });

  it('shows the owner chip and the vault it owns', async () => {
    await render(
      <WalletDetailScreen
        {...setup({ wallet: wallet('derived', { ownsVault: true }), vaultName: 'My vault' })}
      />,
    );
    expect(screen.getByTestId('role-chip')).toBeOnTheScreen();
    expect(screen.getByText('My vault')).toBeOnTheScreen();
  });

  it('removes through the destructive row', async () => {
    const props = setup();
    await render(<WalletDetailScreen {...props} />);
    await fireEvent.press(screen.getByText(detailCopy.remove));
    expect(props.onRemove).toHaveBeenCalledTimes(1);
  });

  it('says why a wallet that owns a vault cannot be removed, in text, and does not offer Remove', async () => {
    const owner = wallet('derived', { ownsVault: true });
    const props = setup({
      wallet: owner,
      wallets: [wallet('derived', { id: walletIdOf(1) }), owner],
      vaultName: 'My vault',
    });
    await render(<WalletDetailScreen {...props} />);
    expect(screen.getByText(removeCopy.blocked.ownsVault('Savings', 'My vault'))).toBeOnTheScreen();
    expect(screen.getByLabelText(detailCopy.remove)).toBeDisabled();
  });

  it('says why the last wallet from the phrase stays', async () => {
    const only = wallet('derived', { id: walletIdOf(1), name: 'Main' });
    await render(<WalletDetailScreen {...setup({ wallet: only, wallets: [only] })} />);
    expect(screen.getByText(removeCopy.blocked.lastDerived)).toBeOnTheScreen();
  });

  it('calls removal "Stop watching" for a watched address', async () => {
    await render(<WalletDetailScreen {...setup({ wallet: wallet('watch') })} />);
    expect(screen.getByText(detailCopy.stopWatching)).toBeOnTheScreen();
  });
});
