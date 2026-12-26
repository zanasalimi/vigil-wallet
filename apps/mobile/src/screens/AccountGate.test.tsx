import { render, screen } from '@testing-library/react-native';

import { fakeSigner } from '../../test/fakes/signer';
import { testAccount, testServices } from '../../test/fakes/services';
import { Text } from 'react-native';
import { WalletProvider } from '../wallet/context';
import type { Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import type { HomeSelectionState } from '../wallet/useHomeSelection';
import { AccountGate } from './AccountGate';

let mockSelection: HomeSelectionState | null = null;
jest.mock('../wallet/useHomeSelection', () => ({
  useHomeSelection: () => mockSelection,
}));

const watched: Wallet = {
  id: walletIdOf(3),
  kind: 'watch',
  name: 'vitalik.eth',
  address: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
  canSign: false,
  ownsVault: false,
  accountIndex: null,
};
const selecting = (wallet: Wallet): HomeSelectionState => ({
  selection: { kind: 'wallet', id: wallet.id },
  lastWallet: wallet,
  lastSigning: wallet,
  select: jest.fn(),
});
beforeEach(() => {
  mockSelection = null;
});

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

describe('AccountGate', () => {
  it('gives the first account to its child once the signer answers', async () => {
    const services = testServices({ signer: fakeSigner({ kind: 'unavailable' }, [testAccount]) });
    await render(
      <WalletProvider services={services}>
        <AccountGate>{(account) => <Text>{account.name}</Text>}</AccountGate>
      </WalletProvider>,
    );
    expect(await screen.findByText('Main')).toBeOnTheScreen();
  });

  it('says so when there is no account', async () => {
    const services = testServices({ signer: fakeSigner({ kind: 'unavailable' }, []) });
    await render(
      <WalletProvider services={services}>
        <AccountGate>{() => <Text>never</Text>}</AccountGate>
      </WalletProvider>,
    );
    expect(await screen.findByText('No account is available in this build yet.')).toBeOnTheScreen();
  });

  it('shows the picked wallet to a screen that only looks, even a watched one', async () => {
    mockSelection = selecting(watched);
    const services = testServices({ signer: fakeSigner({ kind: 'unavailable' }, [testAccount]) });
    await render(
      <WalletProvider services={services}>
        <AccountGate>
          {(account, wallet) => <Text>{`${account.name} ${wallet?.kind ?? 'none'}`}</Text>}
        </AccountGate>
      </WalletProvider>,
    );
    expect(await screen.findByText('vitalik.eth watch')).toBeOnTheScreen();
  });

  it('gives a screen that signs a wallet that can, whatever the pill shows', async () => {
    mockSelection = selecting(watched);
    const services = testServices({ signer: fakeSigner({ kind: 'unavailable' }, [testAccount]) });
    await render(
      <WalletProvider services={services}>
        <AccountGate as="signing">{(account) => <Text>{account.name}</Text>}</AccountGate>
      </WalletProvider>,
    );
    expect(await screen.findByText('Main')).toBeOnTheScreen();
  });
});

describe('AccountGate while it loads', () => {
  it('already shows the header of the screen behind it, so no title pops in later', async () => {
    const signer = fakeSigner({ kind: 'unavailable' }, [testAccount]);
    const services = testServices({
      signer: { ...signer, accounts: () => new Promise(() => undefined) },
    });
    await render(
      <WalletProvider services={services}>
        <AccountGate frame={{ title: 'Send', leading: 'close', onBack: jest.fn() }}>
          {() => null}
        </AccountGate>
      </WalletProvider>,
    );
    expect(screen.getByRole('header', { name: 'Send' })).toBeOnTheScreen();
    expect(screen.getByTestId('nav-back')).toBeOnTheScreen();
  });
});
