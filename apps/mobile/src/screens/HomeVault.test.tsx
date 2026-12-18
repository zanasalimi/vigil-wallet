import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';

import { fakeVaultsService, snapshotOf, vaultSummary } from '../../test/fakes/vaultsService';
import { testAccount, testServices } from '../../test/fakes/services';
import { walletIdOf } from '../../test/fakes/wallets';
import type { Wallet } from '../../modules/signer';
import { walletCopy } from '../copy/wallets';
import { VaultsProvider } from '../vaultbook/context';
import type { VaultSummary, VaultsSnapshot } from '../vaultbook/types';
import { WalletProvider } from '../wallet/context';
import type { HomeWallets } from '../wallet/useHomeWallets';
import type { VaultEntry } from '../wallet/vaultEntries';
import { HomeScreen } from './HomeScreen';

jest.mock('../components/useSlowOp', () => ({ useSlowOp: () => 'idle' }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const noop = () => undefined;
const copy = walletCopy.vaultHome;
const main: Wallet = {
  id: walletIdOf(1),
  kind: 'derived',
  name: 'Main',
  address: '0x1111111111111111111111111111111111111111',
  canSign: true,
  ownsVault: true,
  accountIndex: 0,
};
const entry: VaultEntry = {
  kind: 'vault',
  vault: { chainId: 84532, safe: '0x00000000000000000000000000000000000000aa' },
  name: 'My vault',
  delay: '48h',
  state: 'ready',
  owner: main.id,
};

function wallets(vaults: readonly VaultEntry[], select = jest.fn()): HomeWallets {
  return {
    state: {
      status: 'ready',
      wallets: [main],
      limit: 8,
      keysExhausted: false,
      discoveryPending: false,
      backupStale: false,
      unlisted: 0,
    },
    dropped: [],
    refresh: jest.fn(),
    vaults,
    selection: {
      selection: { kind: 'vault', vault: entry.vault },
      lastWallet: main,
      lastSigning: main,
      select,
    },
    chooseWhenListed: jest.fn(),
  };
}

const nav = {
  withdraw: jest.fn(),
  receive: jest.fn(),
  details: jest.fn(),
  openToken: jest.fn(),
};

async function show(
  summary: Partial<VaultSummary> = {},
  snapshot: Partial<VaultsSnapshot> = {},
  extra: Partial<ComponentProps<typeof HomeScreen>> = {},
  vaults: readonly VaultEntry[] = [entry],
) {
  const services = testServices();
  await render(
    <WalletProvider services={services}>
      <VaultsProvider
        service={fakeVaultsService({
          snapshot: () =>
            Promise.resolve({
              ok: true,
              value: snapshotOf({ owned: [vaultSummary(summary)], ...snapshot }),
            }),
        })}
      >
        <HomeScreen
          account={{ ...testAccount, name: 'Main' }}
          onSend={noop}
          onReceive={noop}
          onApprovals={noop}
          onVault={noop}
          onAlerts={noop}
          onScan={noop}
          onOpenToken={noop}
          onOpenActivity={noop}
          onBackUp={noop}
          onProtection={noop}
          wallets={wallets(vaults)}
          vaultNav={nav}
          {...extra}
        />
      </VaultsProvider>
    </WalletProvider>,
  );
  return services;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Home with a vault selected', () => {
  it('shows the vault total with a Vault chip and reads it aloud with the vault name', async () => {
    await show();
    expect(await screen.findByTestId('vault-chip')).toBeOnTheScreen();
    expect(
      await screen.findByLabelText(copy.heroLabel('My vault', '5 ETH'), { exact: false }),
    ).toBeOnTheScreen();
  });

  it('offers Withdraw, Receive, Top up and Details, and no Send, Swap or Approvals', async () => {
    await show();
    await screen.findByTestId('tile-withdraw');
    for (const id of ['tile-withdraw', 'tile-receive', 'tile-top-up', 'tile-details']) {
      expect(screen.getByTestId(id)).toBeEnabled();
    }
    for (const id of ['tile-send', 'tile-approvals', 'tile-vault']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
  });

  it("opens the vault's own screens from the tiles", async () => {
    await show();
    await fireEvent.press(await screen.findByTestId('tile-withdraw'));
    expect(nav.withdraw).toHaveBeenCalledWith('aa');
    await fireEvent.press(screen.getByTestId('tile-details'));
    expect(nav.details).toHaveBeenCalledWith('aa');
    await fireEvent.press(screen.getByTestId('tile-receive'));
    expect(nav.receive).toHaveBeenCalledWith(entry.vault.safe);
  });

  it('opens the top up sheet for the vault from Top up', async () => {
    await show();
    await fireEvent.press(await screen.findByTestId('tile-top-up'));
    expect(await screen.findByText('Add funds to My vault')).toBeOnTheScreen();
  });

  it('says how many withdrawals wait and when the first is ready', async () => {
    await show({
      status: 'waiting',
      queue: [
        { nonce: 1n, value: 10n ** 17n, to: main.address, readyAt: 1_000 + 86_340 },
        { nonce: 2n, value: 1n, to: main.address, readyAt: 1_000 + 90_000 },
      ],
    });
    expect(await screen.findByText('2 withdrawals waiting')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('2 withdrawals waiting'));
    expect(nav.details).toHaveBeenCalledWith('aa');
  });

  it('warns on a mismatch and turns off Withdraw, Receive and Top up but not Details', async () => {
    await show({}, {}, {}, [{ ...entry, state: 'mismatch' }]);
    expect(await screen.findByText(copy.mismatchTitle)).toBeOnTheScreen();
    expect(screen.getByTestId('tile-withdraw')).toBeDisabled();
    expect(screen.getByTestId('tile-receive')).toBeDisabled();
    expect(screen.getByTestId('tile-top-up')).toBeDisabled();
    expect(screen.getByTestId('tile-details')).toBeEnabled();
  });

  it('says why Withdraw is off when the vault is empty', async () => {
    await show({ balance: 0n });
    expect(await screen.findByTestId('withdraw-reason')).toHaveTextContent(copy.withdrawEmpty);
    expect(screen.getByTestId('tile-withdraw')).toBeDisabled();
    expect(await screen.findByTestId('home-empty')).toBeOnTheScreen();
  });

  it('says why Withdraw is off while offline', async () => {
    await show({}, { offline: true });
    expect(await screen.findByTestId('withdraw-reason')).toHaveTextContent(copy.withdrawOffline);
    expect(screen.getByTestId('tile-withdraw')).toBeDisabled();
  });

  it('shows the vault holdings, and the waiting withdrawals under Activity', async () => {
    await show({
      queue: [{ nonce: 1n, value: 10n ** 17n, to: main.address, readyAt: 1_000 + 3_600 }],
    });
    expect(await screen.findByTestId('home-balance')).toBeOnTheScreen();
    await fireEvent.press(await screen.findByTestId('home-tab-activity'));
    expect(await screen.findByTestId('vault-queue-1')).toBeOnTheScreen();
  });

  it('shows the empty activity words when nothing waits', async () => {
    await show();
    await fireEvent.press(await screen.findByTestId('home-tab-activity'));
    expect(await screen.findByText(copy.activityEmpty)).toBeOnTheScreen();
  });

  it('keeps the wallet-only banners off a vault', async () => {
    await show();
    await screen.findByTestId('tile-withdraw');
    expect(screen.queryByText(/back up/i)).toBeNull();
  });
});
