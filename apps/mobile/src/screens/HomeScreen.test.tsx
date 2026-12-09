import { fireEvent, render, screen } from '@testing-library/react-native';

import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { fakeReader } from '../../test/fakes/reader';
import { balanceKey, markPhraseChecked, markFileExported } from '../store/persona';
import { applyDrafts } from '../alerts/state';
import { emptyAlerts } from '../alerts/types';
import { alertsController } from '../alerts/useAlerts';
import { approvalsController } from '../approvals/useApprovals';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { HomeScreen } from './HomeScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const head = { number: 10n, timestamp: 1n, baseFeePerGas: 1n };
const funded = (balance: bigint) =>
  fakeReader('a', {
    head: () => Promise.resolve(head),
    balance: () => Promise.resolve(balance),
    tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
  });

const noop = () => undefined;
const handlers = {
  onSend: noop,
  onReceive: noop,
  onApprovals: noop,
  onVault: noop,
  onAlerts: noop,
  onScan: noop,
  onOpenToken: noop,
  onOpenActivity: noop,
  onBackUp: noop,
};

async function show(services: WalletServices, extra: Partial<typeof handlers> = {}) {
  await render(
    <WalletProvider services={services}>
      <HomeScreen account={{ ...testAccount, name: 'Account 1' }} {...handlers} {...extra} />
    </WalletProvider>,
  );
}

describe('HomeScreen backup banner', () => {
  it('shows while nothing is backed up and opens the backup screen', async () => {
    const onBackUp = jest.fn();
    await show(testServices(), { onBackUp });
    expect(screen.getByText(copy.backup.bannerTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.backup.bannerBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('home-banner-backup'));
    expect(onBackUp).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a checked phrase', markPhraseChecked],
    ['an exported file', markFileExported],
  ])('is gone with %s', async (_name, mark) => {
    const services = testServices();
    services.persona.set((data) => ({ ...data, backup: mark(data.backup, 1) }));
    await show(services);
    expect(screen.queryByText(copy.backup.bannerTitle)).toBeNull();
  });

  it('cannot be dismissed', async () => {
    await show(testServices());
    expect(screen.queryByLabelText(/dismiss/i)).toBeNull();
  });
});

describe('HomeScreen', () => {
  it('shows the native balance and the testnet note on a testnet', async () => {
    await show(
      testServices({ access: accessWith([funded(5n * 10n ** 17n), funded(5n * 10n ** 17n)]) }),
    );
    expect(await screen.findByText('0.5 ETH')).toBeOnTheScreen();
    expect(screen.getByText('Testnet funds have no real value.')).toBeOnTheScreen();
  });

  it('shows the account pill, the Protected badge and the actions that exist', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.getByLabelText('Account 1')).toBeOnTheScreen();
    expect(await screen.findByText(copy.home.protected)).toBeOnTheScreen();
    expect(screen.getByLabelText('Send')).toBeOnTheScreen();
    expect(screen.getByLabelText('Receive')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Swap')).toBeNull();
    expect(screen.getByLabelText('Approvals')).toBeOnTheScreen();
  });

  it('switches between Tokens and Activity on the underline tabs', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.getByRole('tab', { name: copy.home.tabs.tokens })).toBeSelected();
    await fireEvent.press(screen.getByTestId('home-tab-activity'));
    expect(screen.getByRole('tab', { name: copy.home.tabs.activity })).toBeSelected();
  });

  it('opens send and receive from the tiles', async () => {
    const onSend = jest.fn();
    const onReceive = jest.fn();
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }), {
      onSend,
      onReceive,
    });
    await fireEvent.press(screen.getByLabelText('Send'));
    await fireEvent.press(screen.getByLabelText('Receive'));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onReceive).toHaveBeenCalledTimes(1);
  });

  it('shows the cached list and an offline label when nothing can be reached', async () => {
    const services = testServices({ access: accessWith([]) });
    services.persona.set((data) => ({
      ...data,
      balances: {
        ...data.balances,
        [balanceKey(11155111, testAccount.address)]: {
          chainId: 11155111,
          account: testAccount.address,
          native: 2n * 10n ** 18n,
          nativeAgreement: 'single',
          tokens: [],
          atMs: services.nowMs() - 120_000,
          blockNumber: 1n,
        },
      },
    }));
    await show(services);
    expect(await screen.findByText(/Offline/)).toBeOnTheScreen();
    expect(screen.getByText('2 ETH')).toBeOnTheScreen();
    // Offline the app cannot vouch for anything, so it does not say "Protected".
    expect(screen.queryByText(copy.home.protected)).toBeNull();
  });

  it('shows the mainnet banner only in mainnet mode', async () => {
    const services = testServices({ access: accessWith([funded(1n), funded(1n)]) });
    await show(services);
    expect(screen.queryByText('Mainnet · not audited')).toBeNull();
  });

  it('tells a new account how to get its first tokens', async () => {
    await show(testServices({ access: accessWith([funded(0n), funded(0n)]) }));
    expect(await screen.findByText('Nothing here yet')).toBeOnTheScreen();
  });
});

describe('HomeScreen actions', () => {
  it('lays Send, Receive, Approvals and Vault out across the whole row', async () => {
    await show(testServices());
    const labels = ['tile-send', 'tile-receive', 'tile-approvals', 'tile-vault'].map((id) =>
      screen.getByTestId(id),
    );
    expect(labels).toHaveLength(4);
    expect(screen.getByText(copy.home.approvals)).toBeOnTheScreen();
    const row = screen.getByTestId('tile-send').parent?.parent;
    expect(row?.children).toHaveLength(4);
  });

  it('opens the vault from its tile', async () => {
    const onVault = jest.fn();
    await show(testServices(), { onVault });
    await fireEvent.press(screen.getByTestId('tile-vault'));
    expect(onVault).toHaveBeenCalledTimes(1);
  });

  it('opens the approvals screen from its tile', async () => {
    const onApprovals = jest.fn();
    await show(testServices(), { onApprovals });
    await fireEvent.press(screen.getByTestId('tile-approvals'));
    expect(onApprovals).toHaveBeenCalledTimes(1);
  });
});

describe('HomeScreen alerts', () => {
  it('opens the alert center from the bell and shows how many need the user', async () => {
    const onAlerts = jest.fn();
    const services = testServices();
    services.persona.set((data) => ({
      ...data,
      alerts: applyDrafts(
        emptyAlerts,
        [
          {
            key: 'contract_hacked|1|0x1|',
            kind: 'contract_hacked',
            level: 'red',
            chainId: 1,
            address: '0x52908400098527886E0F7030069857D2E4169EE7',
            role: 'spender',
            nonce: '',
            flagId: '1',
            blockNumber: 1n,
            facts: {},
            count: 1,
          },
        ],
        services.nowMs(),
      ).data,
    }));
    alertsController(services).match();
    await show(services, { onAlerts });
    expect(screen.getByTestId('alerts-badge')).toHaveTextContent('1');
    expect(screen.getByLabelText(alertsCopy.entry(1))).toBeOnTheScreen();
    expect(screen.getByTestId('alert-banner-danger')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('alerts'));
    expect(onAlerts).toHaveBeenCalledTimes(1);
  });

  it('shows no badge and no danger banner while nothing needs the user', async () => {
    await show(testServices());
    expect(screen.queryByTestId('alerts-badge')).toBeNull();
    expect(screen.queryByTestId('alert-banner-danger')).toBeNull();
  });
});

describe('HomeScreen approvals warning', () => {
  const spender = '0x52908400098527886E0F7030069857D2E4169EE7';
  const token = '0xdAC17F958D2ee523a2206206994597C13D831ec7';

  function flagged() {
    const services = testServices();
    const controller = approvalsController(services, { ...testAccount, name: 'Account 1' });
    jest.spyOn(controller, 'load').mockResolvedValue();
    controller.state.set((value) => ({
      ...value,
      chains: [
        {
          chainId: 11155111,
          name: 'Sepolia',
          status: 'ready',
          cached: false,
          riskComplete: true,
          updatedAtMs: 1,
          rows: [
            {
              key: 'row',
              chainId: 11155111,
              token,
              spender,
              standard: 'erc20',
              tokenId: null,
              amount: 5_000_000n,
              confirmed: true,
              revocable: true,
              tokenListed: true,
              approvedAtMs: null,
              risk: { level: 'red', badge: 'hacked', reasons: [] },
              symbol: 'USDC',
              decimals: 6,
            },
          ],
        },
      ],
    }));
    return { services, controller };
  }

  it('warns about a flagged approval, once, until the flagged set changes', async () => {
    const { services } = flagged();
    await show(services);
    expect(screen.getByText(copy.approvals.bannerOneTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.approvals.bannerOne('5 USDC'))).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Dismiss'));
    expect(screen.queryByText(copy.approvals.bannerOneTitle)).toBeNull();
    expect(services.persona.get().approvalBannerDismissed).not.toBe('');
  });

  it('stays quiet when nothing is flagged', async () => {
    await show(testServices());
    expect(screen.queryByTestId('home-banner-approvals')).toBeNull();
  });
});
