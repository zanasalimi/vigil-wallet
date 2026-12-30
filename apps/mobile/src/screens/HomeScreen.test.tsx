import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';

import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { fakeReader } from '../../test/fakes/reader';
import { balanceKey, markPhraseChecked, markFileExported } from '../store/persona';
import { applyDrafts } from '../alerts/state';
import { emptyAlerts } from '../alerts/types';
import { alertsController } from '../alerts/useAlerts';
import { approvalsController } from '../approvals/useApprovals';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { homeCopy, tokenCopy } from '../copy/home';
import { protectionCopy } from '../copy/protection';
import { theme } from '../theme';
import { checkingStatus } from '../protection/status';
import { createProtectionSource, setProtectionSource } from '../protection/source';
import { WalletProvider } from '../wallet/context';
import type { HomeWallets } from '../wallet/useHomeWallets';
import type { Wallet } from '../../modules/signer';
import { walletCopy } from '../copy/wallets';
import { setReduceMotion } from '../motion/reduceMotion';
import { announce } from '../components/a11y';
import { stubMeasureInWindow } from '../../test/fakes/measure';
import { walletIdOf } from '../../test/fakes/wallets';
import type { WalletServices } from '../wallet/services';
import { HomeScreen } from './HomeScreen';

jest.mock('../components/a11y', () => ({
  ...jest.requireActual<typeof import('../components/a11y')>('../components/a11y'),
  announce: jest.fn(),
}));
let mockCompact = false;
let mockPhase = 'idle';
jest.mock('../components/useSlowOp', () => ({ useSlowOp: () => mockPhase }));
jest.mock('../layout/useLayout', () => ({
  useLayout: () => ({
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
    side: 16,
    width: 390,
    height: mockCompact ? 600 : 844,
    windowClass: 'standard',
    compactHeight: mockCompact,
    column: 390,
  }),
}));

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
  onBackUp: noop,
  onProtection: noop,
};

async function show(
  services: WalletServices,
  extra: Partial<ComponentProps<typeof HomeScreen>> = {},
) {
  await render(
    <WalletProvider services={services}>
      <HomeScreen account={{ ...testAccount, name: 'Account 1' }} {...handlers} {...extra} />
    </WalletProvider>,
  );
}

const mainnetServices = (readers: ReturnType<typeof funded>[]) => {
  const services = testServices({ access: accessWith(readers) });
  services.settings.set((value) => ({ ...value, mode: 'mainnet' }));
  return services;
};

describe('HomeScreen banners', () => {
  it('shows the backup banner while nothing is backed up and opens the backup screen', async () => {
    const onBackUp = jest.fn();
    await show(testServices(), { onBackUp });
    expect(await screen.findByText(homeCopy.banners.backup.title)).toBeOnTheScreen();
    expect(screen.getByText(homeCopy.banners.backup.message)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(homeCopy.banners.backup.title));
    expect(onBackUp).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a checked phrase', markPhraseChecked],
    ['an exported file', markFileExported],
  ])('drops the backup banner with %s', async (_name, mark) => {
    const services = testServices();
    services.persona.set((data) => ({ ...data, backup: mark(data.backup, 1) }));
    await show(services);
    await screen.findByTestId('banner-stack');
    expect(screen.queryByText(homeCopy.banners.backup.title)).toBeNull();
  });

  it('cannot dismiss the backup banner', async () => {
    await show(testServices());
    await screen.findByText(homeCopy.banners.backup.title);
    expect(within(screen.getByTestId('banner-backup')).queryByLabelText(/dismiss/i)).toBeNull();
  });

  // The kit's Home never announces the network: real money is confirmed once, in Networks.
  it('adds no network notice on mainnet', async () => {
    const services = testServices();
    services.settings.set((value) => ({ ...value, mode: 'mainnet' }));
    await show(services);
    expect(await screen.findByText(homeCopy.banners.backup.title)).toBeOnTheScreen();
    expect(screen.queryByText("You're on Ethereum")).toBeNull();
    expect(screen.queryByText('Transactions use real money.')).toBeNull();
  });

  it('closes the iPhone delay note and remembers it', async () => {
    const services = testServices();
    services.persona.set((data) => ({ ...data, backup: markPhraseChecked(data.backup, 1) }));
    await show(services);
    expect(await screen.findByText(homeCopy.banners.delayNote.title)).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Dismiss'));
    expect(screen.queryByText(homeCopy.banners.delayNote.title)).toBeNull();
    expect(services.persona.get().delayNoteDismissed).toBe(true);
  });
});

describe('HomeScreen protection pill', () => {
  afterEach(() => {
    setProtectionSource(createProtectionSource(checkingStatus));
  });

  it('says Checking until the core has spoken, never Protected', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(await screen.findByText(protectionCopy.pill.checking)).toBeOnTheScreen();
    expect(screen.queryByText(protectionCopy.pill.protected)).toBeNull();
  });

  it('reads the level from the shared status and opens Protection', async () => {
    const onProtection = jest.fn();
    setProtectionSource(
      createProtectionSource({ ...checkingStatus, level: 'protected', checkedAtMs: 1 }),
    );
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }), { onProtection });
    await fireEvent.press(await screen.findByText(protectionCopy.pill.protected));
    expect(onProtection).toHaveBeenCalledTimes(1);
  });

  it('moves into the header row at compact height and drops the change line', async () => {
    mockCompact = true;
    try {
      await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
      const pill = await screen.findByTestId('protection-pill');
      expect(screen.getByTestId('alerts').parent?.parent?.parent).toBe(pill.parent?.parent);
    } finally {
      mockCompact = false;
    }
  });
});

describe('HomeScreen hero', () => {
  it('marks a testnet with the Test mode chip and says the funds are worthless', async () => {
    await show(
      testServices({ access: accessWith([funded(25n * 10n ** 16n), funded(25n * 10n ** 16n)]) }),
    );
    expect((await screen.findAllByLabelText('0.2500 ETH')).length).toBeGreaterThan(0);
    expect(screen.getByTestId('test-mode-chip')).toBeOnTheScreen();
    expect(screen.getByText(homeCopy.testFunds)).toBeOnTheScreen();
  });

  it('shows a skeleton and no money before the first balances arrive', async () => {
    const pending = fakeReader('a', { head: () => new Promise(() => undefined) });
    await show(testServices({ access: accessWith([pending, pending]) }));
    expect(screen.getByLabelText(homeCopy.loading.hero)).toBeOnTheScreen();
    expect(screen.getByTestId('home-skeleton')).toBeOnTheScreen();
    expect(screen.queryByText('Nothing here yet')).toBeNull();
  });

  it('says prices are unavailable and shows tokens only when no price loaded on mainnet', async () => {
    await show(mainnetServices([funded(10n ** 18n), funded(10n ** 18n)]));
    expect(await screen.findByText(homeCopy.pricesUnavailable)).toBeOnTheScreen();
    expect(screen.getByText(homeCopy.pricesUnavailableNote)).toBeOnTheScreen();
  });

  it('labels the total with its change today and shows no period label', async () => {
    const services = mainnetServices([funded(10n ** 18n), funded(10n ** 18n)]);
    const e18 = 10n ** 18n;
    services.prices.set({
      asOfMs: services.nowMs(),
      entries: [{ chainId: 1, token: null, usdE18: 3000n * e18, usd24hAgoE18: 2900n * e18 }],
    });
    await show(services);
    expect(
      await screen.findByLabelText('Total balance $3,000.00, up 3.45% today'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('home-delta')).toBeOnTheScreen();
    expect(screen.getByText('$100.00 (3.45%)')).toBeOnTheScreen();
    expect(screen.queryByText(/today/)).toBeNull();
  });

  it('hides the change line at compact height', async () => {
    mockCompact = true;
    try {
      const services = mainnetServices([funded(10n ** 18n), funded(10n ** 18n)]);
      const e18 = 10n ** 18n;
      services.prices.set({
        asOfMs: services.nowMs(),
        entries: [{ chainId: 1, token: null, usdE18: 3000n * e18, usd24hAgoE18: 2900n * e18 }],
      });
      await show(services);
      await screen.findByLabelText(/Total balance/);
      expect(screen.queryByTestId('home-delta')).toBeNull();
    } finally {
      mockCompact = false;
    }
  });
});

describe('HomeScreen slow loading', () => {
  afterEach(() => {
    mockPhase = 'idle';
  });

  it('stays quiet while the wait is short', async () => {
    mockPhase = 'working';
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.queryByText(homeCopy.slow.explain)).toBeNull();
  });

  it('explains after 2 seconds in plain words', async () => {
    mockPhase = 'explain';
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.getByText(homeCopy.slow.explain)).toBeOnTheScreen();
  });

  it('offers Keep waiting and Try again after 10 seconds', async () => {
    mockPhase = 'stuck';
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.getByText(homeCopy.slow.stuck)).toBeOnTheScreen();
    expect(screen.getByText(homeCopy.slow.keepWaiting)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(homeCopy.slow.tryAgain));
  });
});

describe('HomeScreen', () => {
  it('shows the account pill and the actions that exist', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.getByLabelText('Account 1, switch wallet')).toBeOnTheScreen();
    expect(screen.getByLabelText('Send')).toBeOnTheScreen();
    expect(screen.getByLabelText('Receive')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Swap')).toBeNull();
    expect(screen.getByLabelText('Approvals')).toBeOnTheScreen();
  });

  it('has no Connected apps row; Settings and scan reach it', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.queryByText(/connected apps/i)).toBeNull();
  });

  it('switches between Tokens and Activity on the tabs', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.getByRole('tab', { name: homeCopy.tabs.tokens })).toBeSelected();
    await fireEvent.press(screen.getByTestId('home-tab-activity'));
    expect(screen.getByRole('tab', { name: homeCopy.tabs.activity })).toBeSelected();
  });

  it('opens on Activity when a send has just finished', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }), {
      showActivity: true,
    });
    expect(screen.getByRole('tab', { name: homeCopy.tabs.activity })).toBeSelected();
  });

  it('has no network chips: the kit filters nothing on Home', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    expect(screen.queryByText(homeCopy.allNetworks)).toBeNull();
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

  it('shows the cached list with its age, Offline on the pill, and no banner about reaching anything', async () => {
    const services = testServices({ access: accessWith([]) });
    services.persona.set((data) => ({
      ...data,
      backup: markPhraseChecked(data.backup, 1),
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
    expect(
      await screen.findByText("Balances are from 2 min ago. Sending waits until you're back."),
    ).toBeOnTheScreen();
    expect(screen.getAllByLabelText('2.0000 ETH').length).toBeGreaterThan(0);
    expect(screen.getByText(protectionCopy.pill.offline)).toBeOnTheScreen();
    expect(screen.queryByText(/Can't reach/)).toBeNull();
    // The kit dims Send only for a watch-only wallet; the send screen handles being offline itself.
    expect(screen.getByTestId('tile-send')).toBeEnabled();
  });

  it('keeps its own gap above the tiles when the notice sits below them', async () => {
    await show(testServices({ access: accessWith([funded(1n)]) }));
    await screen.findByText(homeCopy.banners.backup.title);
    expect(screen.getByTestId('home-tiles')).not.toHaveStyle({ marginTop: 0 });
  });

  it('keeps only the notice about the service above the tiles and lists the rest below them', async () => {
    setProtectionSource(
      createProtectionSource({
        ...checkingStatus,
        level: 'limited',
        reasons: [{ reason: 'backend_unreachable', chainId: null }],
      }),
    );
    try {
      await show(testServices({ access: accessWith([funded(1n)]) }));
      await screen.findByText(homeCopy.banners.backup.title);
      const order = screen
        .getAllByTestId(
          /^(home-tiles|banner-(protection-backend_unreachable-all|backup|delay-note))$/,
        )
        .map((node) => node.props['testID'] as string);
      expect(order).toEqual([
        'banner-protection-backend_unreachable-all',
        'home-tiles',
        'banner-backup',
        'banner-delay-note',
      ]);
    } finally {
      setProtectionSource(createProtectionSource(checkingStatus));
    }
  });

  it('puts a warning that arrives after first paint below the tiles, so they never move under a finger', async () => {
    const source = createProtectionSource(checkingStatus);
    setProtectionSource(source);
    try {
      await show(testServices({ access: accessWith([funded(1n)]) }));
      const tiles = await screen.findByTestId('home-tiles');
      const before = tiles.parent?.children.indexOf(tiles) ?? -1;
      await act(() => {
        source.set({
          ...checkingStatus,
          level: 'limited',
          reasons: [{ reason: 'watcher_behind', chainId: null }],
          checkedAtMs: 1,
        });
      });
      expect(screen.getByTestId('home-tiles').parent?.children.indexOf(tiles)).toBe(before);
    } finally {
      setProtectionSource(createProtectionSource(checkingStatus));
    }
  });

  it('lists a new account zero balances as rows, with no empty state, as the kit does', async () => {
    await show(testServices({ access: accessWith([funded(0n), funded(0n)]) }));
    await screen.findByTestId('home-tiles');
    expect(screen.queryByTestId('home-empty')).toBeNull();
    expect(screen.queryByText('Nothing here yet')).toBeNull();
    expect(screen.getAllByTestId(/^token-.*-wrap$/).length).toBeGreaterThan(0);
  });
});

describe('HomeScreen hidden tokens', () => {
  const stranger = '0x1111111111111111111111111111111111111111';
  const seeded = (choice?: 'hidden' | 'shown') => {
    const services = testServices({
      access: accessWith([
        fakeReader('a', {
          head: () => Promise.resolve(head),
          balance: () => Promise.resolve(1n),
          tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 5n)),
        }),
        funded(1n),
      ]),
    });
    services.persona.set((data) => ({
      ...data,
      discovered: [
        { chainId: 11155111, address: stranger, symbol: 'FOO', name: 'Foo', decimals: 18 },
      ],
      tokenChoices: choice === undefined ? {} : { [`11155111:${stranger}`]: choice },
    }));
    return services;
  };

  it('collects tokens Vigil cannot verify under a count and says why', async () => {
    await show(seeded());
    expect(await screen.findByText(homeCopy.hiddenGroup(1))).toBeOnTheScreen();
    expect(screen.getByText(homeCopy.hiddenLine)).toBeOnTheScreen();
    expect(screen.queryByText('Foo')).toBeNull();
  });

  it('lists a token added on purpose at zero balance under Hidden', async () => {
    const services = testServices({ access: accessWith([funded(1n), funded(1n)]) });
    services.persona.set((data) => ({
      ...data,
      discovered: [
        { chainId: 11155111, address: stranger, symbol: 'FOO', name: 'Foo', decimals: 18 },
      ],
      tokenChoices: { [`11155111:${stranger}`]: 'hidden' },
    }));
    await show(services);
    expect(await screen.findByText(homeCopy.hiddenGroup(1))).toBeOnTheScreen();
  });

  it('asks before showing one, and shows it on confirm', async () => {
    const services = seeded();
    await show(services);
    await fireEvent.press(await screen.findByTestId('hidden-toggle'));
    await fireEvent.press(screen.getByText('Foo'));
    expect(await screen.findByText(tokenCopy.visibility.showTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(tokenCopy.visibility.showAction));
    expect(services.persona.get().tokenChoices[`11155111:${stranger}`]).toBe('shown');
  });

  it('shows a hidden row quieter than a shown one', async () => {
    await show(seeded());
    await fireEvent.press(await screen.findByTestId('hidden-toggle'));
    const row = screen.getByTestId(`hidden-11155111:${stranger}-wrap`);
    const style: ViewStyle | undefined = row.props['style'] as ViewStyle | undefined;
    expect(StyleSheet.flatten(style)?.opacity).toBe(theme.opacity.dimmed);
  });

  it('hides a shown token from a press and hold, after asking', async () => {
    const services = seeded('shown');
    await show(services);
    await fireEvent(await screen.findByTestId(`token-11155111:${stranger}`), 'longPress');
    expect(await screen.findByText(tokenCopy.visibility.hideTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(tokenCopy.visibility.hideAction));
    expect(services.persona.get().tokenChoices[`11155111:${stranger}`]).toBe('hidden');
  });

  it('keeps it hidden on Keep hidden', async () => {
    const services = seeded();
    await show(services);
    await fireEvent.press(await screen.findByTestId('hidden-toggle'));
    await fireEvent.press(screen.getByText('Foo'));
    await fireEvent.press(await screen.findByText(tokenCopy.visibility.keepHidden));
    expect(services.persona.get().tokenChoices[`11155111:${stranger}`]).toBeUndefined();
  });

  it('renders no group when nothing is hidden', async () => {
    await show(testServices({ access: accessWith([funded(1n), funded(1n)]) }));
    await screen.findByTestId('protection-pill');
    expect(screen.queryByTestId('hidden-toggle')).toBeNull();
  });
});

describe('HomeScreen actions', () => {
  it('lays Send, Receive and Approvals out across the whole row, with no Vault or Swap tile', async () => {
    await show(testServices());
    const labels = ['tile-send', 'tile-receive', 'tile-approvals'].map((id) =>
      screen.getByTestId(id),
    );
    expect(labels).toHaveLength(3);
    expect(screen.queryByTestId('tile-vault')).toBeNull();
    expect(screen.queryByText(/swap/i)).toBeNull();
    expect(screen.getByText(copy.home.approvals)).toBeOnTheScreen();
    const row = screen.getByTestId('tile-send').parent?.parent;
    expect(row?.children).toHaveLength(3);
  });

  it('draws Approvals as the primary white tile and Send and Receive plain', async () => {
    await show(testServices());
    expect(screen.getByTestId('tile-approvals-surface')).toHaveStyle({
      backgroundColor: theme.color.action.primary,
    });
    for (const id of ['tile-send', 'tile-receive']) {
      expect(screen.getByTestId(`${id}-surface`)).toHaveStyle({
        backgroundColor: theme.color.background['surface-1'],
      });
    }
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
    expect(screen.getByTestId('alerts-badge')).toBeOnTheScreen();
    expect(screen.getByLabelText(homeCopy.bell(1))).toBeOnTheScreen();
    // The red alert is the pill, as the design draws it, and no card repeats it.
    expect(screen.queryByTestId('banner-danger')).toBeNull();
    expect(screen.getByText(alertsCopy.pill.needsYou(1))).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('alerts'));
    expect(onAlerts).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText(alertsCopy.pill.needsYouSpoken(1)));
    expect(onAlerts).toHaveBeenCalledTimes(2);
  });

  it('offers the missed-alerts review as a button, as the alerts screen does', async () => {
    const onApprovals = jest.fn();
    const services = testServices();
    services.persona.set((data) => ({ ...data, alerts: { ...data.alerts, missed: true } }));
    alertsController(services).match();
    await show(services, { onApprovals });
    const action = await screen.findByRole('button', { name: alertsCopy.missed.action });
    await fireEvent.press(action);
    expect(onApprovals).toHaveBeenCalledTimes(1);
  });

  it('puts the protection state back in the pill while nothing needs the user', async () => {
    await show(testServices());
    expect(screen.queryByTestId('alerts-pill')).toBeNull();
    expect(screen.getByTestId('protection-pill')).toBeOnTheScreen();
  });

  it('shows no badge and no danger banner while nothing needs the user', async () => {
    await show(testServices());
    expect(screen.queryByTestId('alerts-badge')).toBeNull();
    expect(screen.queryByTestId('banner-danger')).toBeNull();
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

  // The kit's Home has no card for flagged approvals: they reach the person through the pill and
  // the alerts, so a flagged row must not add a banner here.
  it('adds no banner for a flagged approval', async () => {
    const { services } = flagged();
    await show(services);
    await screen.findByTestId('protection-pill');
    expect(screen.queryByText(/approvals? needs? a look/)).toBeNull();
    expect(screen.queryByText('Some apps can still spend your tokens.')).toBeNull();
  });

  it('stays quiet when nothing is flagged', async () => {
    await show(testServices());
    await screen.findByTestId('protection-pill');
    expect(screen.queryByText(/approvals? needs? a look/)).toBeNull();
  });
});

describe('HomeScreen wallet pill', () => {
  const listed = (name: string, serial: number, overrides: Partial<Wallet> = {}): Wallet => ({
    id: walletIdOf(serial),
    kind: 'derived',
    name,
    address: `0x${String(serial).repeat(40)}`,
    canSign: true,
    ownsVault: false,
    accountIndex: serial - 1,
    ...overrides,
  });
  const view = (overrides: Partial<HomeWallets> = {}): HomeWallets => {
    const main = listed('Main', 1);
    const wallets = [main, listed('Savings', 2)];
    return {
      state: {
        status: 'ready',
        wallets,
        limit: 8,
        keysExhausted: false,
        discoveryPending: false,
        backupStale: false,
        unlisted: 0,
      },
      dropped: [],
      refresh: jest.fn(),
      vaults: [],
      selection: {
        selection: { kind: 'wallet', id: walletIdOf(1) },
        lastWallet: main,
        lastSigning: main,
        select: jest.fn(),
      },
      chooseWhenListed: jest.fn(),
      ...overrides,
    };
  };

  beforeEach(() => {
    stubMeasureInWindow();
  });

  const open = async () => {
    await fireEvent.press(screen.getByRole('button', { name: 'Main, switch wallet' }));
  };

  it('lists the wallets in the menu and switches on a pick', async () => {
    const wallets = view();
    await show(testServices(), { account: { ...testAccount, name: 'Main' }, wallets });
    await open();
    await fireEvent.press(await screen.findByRole('menuitem', { name: /^Savings/ }));
    expect(wallets.selection?.select).toHaveBeenCalledWith({
      kind: 'wallet',
      id: walletIdOf(2),
    });
    expect(announce).toHaveBeenCalledWith('Switched to Savings');
  });

  it('opens the add sheet from Add or import', async () => {
    await show(testServices(), { account: { ...testAccount, name: 'Main' }, wallets: view() });
    await open();
    await fireEvent.press(await screen.findByRole('button', { name: 'Add or import' }));
    expect(await screen.findByText('Watch an address')).toBeOnTheScreen();
  });

  it('shows the unreadable-list banner with Try again and the first wallet only', async () => {
    const first = listed('Main', 1);
    const wallets = view({ state: { status: 'unreadable', first } });
    await show(testServices(), { account: { ...testAccount, name: 'Main' }, wallets });
    expect(screen.getByText(walletCopy.notices.unreadable.title)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(walletCopy.notices.unreadable.retry));
    expect(wallets.refresh).toHaveBeenCalledTimes(1);
    await open();
    expect(await screen.findAllByRole('menuitem')).toHaveLength(1);
  });

  it('opens the picker to remove a wallet from the unlisted-keys notice, and opens its detail without switching', async () => {
    const onOpenWallet = jest.fn();
    const base = view();
    const wallets = view({
      state: base.state.status === 'ready' ? { ...base.state, unlisted: 2 } : base.state,
    });
    await show(testServices(), {
      account: { ...testAccount, name: 'Main' },
      wallets,
      onOpenWallet,
    });
    await fireEvent.press(await screen.findByText(walletCopy.notices.unlisted.title(2)));
    await fireEvent.press(await screen.findByTestId('choose-row-2'));
    expect(onOpenWallet).toHaveBeenCalledWith(walletIdOf(2));
    expect(wallets.selection?.select).not.toHaveBeenCalled();
  });

  it('says the imported wallets are shown again once none is left unlisted', async () => {
    const base = view();
    const withUnlisted = view({
      state: base.state.status === 'ready' ? { ...base.state, unlisted: 1 } : base.state,
    });
    const services = testServices();
    const element = (wallets: HomeWallets) => (
      <WalletProvider services={services}>
        <HomeScreen account={{ ...testAccount, name: 'Main' }} {...handlers} wallets={wallets} />
      </WalletProvider>
    );
    const { rerender } = await render(element(withUnlisted));
    await rerender(element(view()));
    expect(await screen.findByText(walletCopy.notices.unlisted.shownAgain)).toBeOnTheScreen();
  });

  it('says how many wallets a phrase restore found', async () => {
    const services = testServices();
    services.persona.set((data) => ({
      ...data,
      restoreNote: 'pending',
    }));
    await show(services, { account: { ...testAccount, name: 'Main' }, wallets: view() });
    expect(await screen.findByText(walletCopy.notices.restore.found(2))).toBeOnTheScreen();
  });

  it('tells once that a wallet became a guardian account', async () => {
    const services = testServices();
    await show(services, {
      account: { ...testAccount, name: 'Main' },
      wallets: view({ dropped: [{ id: walletIdOf(3), name: 'Old key' }] }),
    });
    expect(await screen.findByText('Old key is now a guardian account')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(walletCopy.guardianNotice.dismiss));
    await waitFor(() => {
      expect(screen.queryByText('Old key is now a guardian account')).toBeNull();
    });
    expect(services.persona.get().guardianNoticeSeen).toEqual([walletIdOf(3)]);
  });

  it('says the explainer once in the menu', async () => {
    const services = testServices();
    await show(services, { account: { ...testAccount, name: 'Main' }, wallets: view() });
    await open();
    expect(await screen.findByText(walletCopy.menu.explainer)).toBeOnTheScreen();
    expect(services.persona.get().walletMenuExplained).toBe(true);
  });

  it('hands a vault that is not ready to the vault tab from its row', async () => {
    const onOpenVaultEntry = jest.fn();
    const vault = {
      kind: 'vault' as const,
      vault: { chainId: 84532, safe: '0x1111111111111111111111111111111111111111' as const },
      name: 'My vault',
      delay: '24h' as const,
      state: 'setup_not_finished' as const,
      owner: walletIdOf(1),
    };
    await show(testServices(), {
      account: { ...testAccount, name: 'Main' },
      wallets: view({ vaults: [vault] }),
      onOpenVaultEntry,
    });
    await open();
    await fireEvent.press(await screen.findByRole('menuitem', { name: /^My vault, vault/ }));
    expect(onOpenVaultEntry).toHaveBeenCalledWith(vault);
  });

  it("shows the hero skeleton, never the old wallet's total, when the picked wallet has nothing cached", async () => {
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
          atMs: services.nowMs(),
          blockNumber: 1n,
        },
      },
    }));
    const other = '0x1111111111111111111111111111111111111111' as const;
    const screenFor = (account: typeof testAccount) => (
      <WalletProvider services={services}>
        <HomeScreen account={account} {...handlers} />
      </WalletProvider>
    );
    const { rerender } = await render(screenFor({ ...testAccount, name: 'Main' }));
    expect(screen.getAllByLabelText('2.0000 ETH').length).toBeGreaterThan(0);
    await rerender(screenFor({ ...testAccount, address: other, name: 'Savings' }));
    expect(screen.getByLabelText(homeCopy.loading.hero)).toBeOnTheScreen();
    expect(screen.queryByLabelText('2.0000 ETH')).toBeNull();
  });

  describe('with reduced motion', () => {
    afterEach(() => {
      setReduceMotion(false);
    });

    it('still opens the menu, switches on a pick and announces it', async () => {
      setReduceMotion(true);
      jest.useFakeTimers();
      const wallets = view();
      await show(testServices(), { account: { ...testAccount, name: 'Main' }, wallets });
      await open();
      await fireEvent.press(await screen.findByRole('menuitem', { name: /^Savings/ }));
      expect(wallets.selection?.select).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith('Switched to Savings');
      jest.useRealTimers();
    });
  });
});
