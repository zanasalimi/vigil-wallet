import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import { Linking, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { applyDrafts, resolveAlert } from '../alerts/state';
import { emptyAlerts, type AlertDraft } from '../alerts/types';
import { alertsController } from '../alerts/useAlerts';
import type { ApprovalRow } from '../approvals/rows';
import { approvalsController } from '../approvals/useApprovals';
import { ownerBook, safeA } from '../../test/fakes/adapter';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { fakeReader } from '../../test/fakes/reader';
import { accessWith, testAccount, testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { useVaultsSnapshot } from '../vaultbook/context';
import { AlertDetailScreen } from './AlertDetailScreen';

// The dot grid runs a frame loop that spins forever under fake timers, so it is stood in for.
jest.mock('../components/DotMatrix', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { DotMatrix: () => <View /> };
});

jest.mock('../vaultbook/context', () => ({
  useVaultsSnapshot: jest.fn(() => ({ state: { status: 'loading' }, reload: jest.fn() })),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const usdc = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
const chainId = 11155111;

const draft = (overrides: Partial<AlertDraft> = {}): AlertDraft => ({
  key: `contract_hacked|${String(chainId)}|${spender.toLowerCase()}|`,
  kind: 'contract_hacked',
  level: 'red',
  chainId,
  address: spender,
  role: 'spender',
  nonce: '',
  flagId: '1',
  blockNumber: 1n,
  facts: { victims: 31 },
  count: 1,
  ...overrides,
});

const approvalRow: ApprovalRow = {
  key: `${String(chainId)}|erc20|${usdc.toLowerCase()}|${spender.toLowerCase()}|`,
  chainId,
  token: usdc,
  spender,
  standard: 'erc20',
  tokenId: null,
  amount: 2n ** 255n,
  confirmed: true,
  revocable: true,
  tokenListed: true,
  approvedAtMs: null,
  risk: { level: 'red', badge: 'hacked', reasons: [] },
  symbol: 'USDC',
  decimals: 6,
};

function setup(overrides: Partial<AlertDraft> = {}, reader = fakeReader('a')) {
  const services = testServices({ access: accessWith([reader]) });
  const alert = draft(overrides);
  services.persona.set((persona) => ({
    ...persona,
    alerts: applyDrafts(emptyAlerts, [alert], services.clock.now).data,
  }));
  const approvals = approvalsController(services, testAccount_);
  jest.spyOn(approvals, 'load').mockResolvedValue();
  approvals.state.set((value) => ({
    ...value,
    chains: [
      {
        chainId,
        name: 'Sepolia',
        status: 'ready',
        rows: [{ ...approvalRow, chainId: alert.chainId }],
        cached: false,
        riskComplete: true,
        updatedAtMs: 1,
      },
    ],
  }));
  return { services, alert, approvals };
}

const testAccount_ = { ...testAccount, name: 'Account 1' };

async function show(services: WalletServices, key: string, walletShown: Wallet | null = null) {
  const handlers = {
    onBack: jest.fn(),
    onOpenAlert: jest.fn(),
    onOpenActivity: jest.fn(),
    onAddFunds: jest.fn(),
  };
  await render(
    <WalletProvider services={services}>
      <AlertDetailScreen
        account={testAccount_}
        walletShown={walletShown}
        alertKey={key}
        {...handlers}
      />
    </WalletProvider>,
  );
  return handlers;
}

describe('AlertDetailScreen, hack alert', () => {
  it('sets each paragraph in by the same amount as the label above it', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    const label = StyleSheet.flatten(
      screen.getByText(alertsCopy.detail.whatToDo).props['style'] as StyleProp<ViewStyle>,
    );
    for (const id of ['alert-happened', 'alert-todo']) {
      const body = StyleSheet.flatten(
        screen.getByTestId(id).props['style'] as StyleProp<ViewStyle>,
      );
      expect(body?.paddingHorizontal).toBe(label?.paddingHorizontal);
    }
  });

  it('says what happened from the alert, with the victim count from the feed', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.getByText(alertsCopy.detail.hackedTitle('An app'))).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.detail.whatHappened)).toBeOnTheScreen();
    expect(screen.getByTestId('alert-happened')).toHaveTextContent(
      "An app's contract was taken over. It's pulling tokens from every wallet that approved it: 31 so far.",
    );
    expect(screen.getByText(alertsCopy.detail.whatToDo)).toBeOnTheScreen();
    expect(
      screen.getByText(alertsCopy.detail.hackedBody('An app', 'USDC', null)),
    ).toBeOnTheScreen();
  });

  it('drops the count from the sentence when the feed gives none', async () => {
    const { services, alert } = setup({ facts: {} });
    await show(services, alert.key);
    expect(screen.getByTestId('alert-happened')).toHaveTextContent(/approved it\.$/);
  });

  it('lists what is at risk, who can spend it and the wallet in one card', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.getByTestId('alert-at-risk')).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.atRisk)).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.detail.canSpend)).toBeOnTheScreen();
    expect(screen.getByTestId('alert-spender')).toHaveTextContent(/An app · 0x5290…9EE7/);
    expect(screen.getByText('Unlimited')).toBeOnTheScreen();
    expect(screen.queryByTestId('alert-victims')).toBeNull();
  });

  // A token that is not on the bundled list keeps its monogram: a logo would be a claim.
  it('puts the network badge on the token logo', async () => {
    const { services, alert } = setup({ chainId: 8453, key: 'contract_hacked|8453|x|' });
    await show(services, alert.key);
    expect(
      screen.getByTestId('token-avatar-network', { includeHiddenElements: true }),
    ).toBeTruthy();
  });

  it('has no status pill or wallet row above the hero', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.queryByTestId('alert-pill')).toBeNull();
    expect(screen.queryByTestId('alert-wallet')).toBeNull();
  });

  it('offers no Mark as seen beside Revoke, since revoking settles the alert', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.getByTestId('alert-revoke')).toBeOnTheScreen();
    expect(screen.queryByTestId('alert-handle')).toBeNull();
  });

  it('keeps Revoke above the Details row, not pinned over it', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    const scroll = within(screen.getByTestId('alert-scroll'));
    expect(scroll.getByTestId('alert-revoke')).toBeOnTheScreen();
    expect(scroll.getByTestId('alert-details')).toBeOnTheScreen();
  });

  it('names the wallet and offers Revoke only when that wallet can sign', async () => {
    const mine: Wallet = {
      id: walletIdOf(1),
      kind: 'derived',
      name: 'Savings',
      address: testAccount.address,
      canSign: true,
      ownsVault: false,
      accountIndex: 1,
    };
    const { services, alert } = setup();
    await show(services, alert.key, mine);
    expect(screen.getByText(alertsCopy.detail.yourWallet)).toBeOnTheScreen();
    expect(screen.getByTestId('alert-wallet-chip')).toHaveAccessibleName('Savings');
    // A chip aligns itself to the start, so the row centres it or it sits above the label.
    expect(screen.getByTestId('alert-wallet-chip-slot')).toHaveStyle({ alignSelf: 'center' });
    expect(screen.getByTestId('alert-revoke')).toBeOnTheScreen();
  });

  it('never offers Revoke for a watched wallet', async () => {
    const watched: Wallet = {
      id: walletIdOf(2),
      kind: 'watch',
      name: 'vitalik.eth',
      address: testAccount.address,
      canSign: false,
      ownsVault: false,
      accountIndex: null,
    };
    const { services, alert } = setup();
    await show(services, alert.key, watched);
    expect(screen.getByTestId('alert-wallet-chip')).toHaveAccessibleName('vitalik.eth, watch only');
    expect(screen.queryByTestId('alert-revoke')).toBeNull();
  });

  it('revokes the largest exposure with one tap', async () => {
    const { services, alert, approvals } = setup();
    const revoke = jest.spyOn(approvals, 'revoke').mockResolvedValue();
    await show(services, alert.key);
    await fireEvent.press(screen.getByTestId('alert-revoke'));
    expect(revoke).toHaveBeenCalledWith(approvalRow);
  });

  it('disables Revoke offline and says why', async () => {
    const { services, alert } = setup();
    services.connectivity.set({ offline: true });
    await show(services, alert.key);
    expect(screen.getByTestId('alert-offline')).toHaveTextContent(
      new RegExp(alertsCopy.detail.offline.title),
    );
    expect(screen.getByTestId('alert-offline')).toHaveTextContent(
      new RegExp(alertsCopy.detail.offline.body.slice(0, -1)),
    );
    expect(screen.getByTestId('alert-revoke')).toHaveProp('accessibilityState', {
      disabled: true,
      busy: false,
    });
  });

  it('offers to switch network when the chain is not enabled in this mode', async () => {
    const { services, alert } = setup({
      chainId: 8453,
      key: 'contract_hacked|8453|x|',
    });
    await show(services, alert.key);
    expect(screen.queryByTestId('alert-revoke')).toBeNull();
    await fireEvent.press(screen.getByTestId('alert-switch-network'));
    expect(services.settings.get().mode).toBe('mainnet');
  });

  it('shows the reason a revoke failed in plain words', async () => {
    const { services, alert, approvals } = setup();
    await show(services, alert.key);
    approvals.state.set((value) => ({ ...value, notice: { kind: 'revoke-failed' } }));
    expect(await screen.findByTestId('alert-notice')).toHaveTextContent(/Nothing changed/);
    expect(screen.getByTestId('alert-notice')).toHaveTextContent(/is busy/);
  });

  it('marks the alert handled and goes back when nothing is exposed', async () => {
    const { services, alert } = setup({
      key: 'vault_config_changed|x',
      kind: 'vault_config_changed',
      role: 'vault',
      level: 'caution',
      facts: {},
    });
    const { onBack } = await show(services, alert.key);
    await fireEvent.press(screen.getByTestId('alert-handle'));
    // No readable account has an approval record, so there is nothing to warn about.
    await screen.findByTestId('alert-handle').catch(() => undefined);
    expect(onBack).toHaveBeenCalled();
    expect(services.persona.get().alerts.items[0]?.state).not.toBe('open');
  });
});

describe('AlertDetailScreen, revoke fee', () => {
  const feeReader = fakeReader('fee', {
    head: () => Promise.resolve({ number: 1n, timestamp: 1n, baseFeePerGas: 10n ** 9n }),
    priorityFee: () => Promise.resolve(10n ** 9n),
  });
  const priced = (services: ReturnType<typeof testServices>, chain: number) => {
    services.settings.set((value) => ({ ...value, mode: 'mainnet' }));
    services.prices.set({
      asOfMs: services.clock.now,
      entries: [{ chainId: chain, token: null, usdE18: 3000n * 10n ** 18n, usd24hAgoE18: null }],
    });
  };

  it('promises a dollar fee on a standard network', async () => {
    const { services, alert } = setup({ chainId: 1, key: 'contract_hacked|1|x|' }, feeReader);
    priced(services, 1);
    await show(services, alert.key);
    expect(
      await screen.findByText(alertsCopy.detail.hackedBody('An app', 'USDC', 'about $0.59')),
    ).toBeOnTheScreen();
  });

  it('gives no figure on OP-stack networks, whose layer-one fee it cannot see', async () => {
    const { services, alert } = setup({ chainId: 8453, key: 'contract_hacked|8453|x|' }, feeReader);
    priced(services, 8453);
    await show(services, alert.key);
    expect(
      await screen.findByText(alertsCopy.detail.hackedBody('An app', 'USDC', null)),
    ).toBeOnTheScreen();
  });
});

describe('AlertDetailScreen, vault alerts', () => {
  const vaultAlert = () =>
    setup({
      key: `vault_config_changed|84532|${safeA}|`,
      kind: 'vault_config_changed',
      chainId: 84532,
      address: safeA,
      role: 'vault',
      level: 'caution',
      facts: {},
    });

  it('names the vault under the title from the saved book, before any chain read', async () => {
    const { services, alert } = vaultAlert();
    services.book.store.set({ status: 'ok', book: ownerBook });
    await show(services, alert.key);
    expect(screen.getByTestId('alert-when')).toHaveTextContent(/^Savings on Base Sepolia · /);
  });

  it('says what kind of alert it is in words, and calls the address a vault address', async () => {
    const { services, alert } = vaultAlert();
    await show(services, alert.key);
    await fireEvent.press(screen.getByTestId('alert-details'));
    const technical = within(screen.getByTestId('alert-technical'));
    expect(
      technical.getByText(alertsCopy.detail.technical.kinds.vault_config_changed),
    ).toBeOnTheScreen();
    expect(technical.queryByText('vault_config_changed')).toBeNull();
    expect(technical.getByText(alertsCopy.detail.technical.vault)).toBeOnTheScreen();
    expect(technical.queryByText(alertsCopy.detail.technical.app)).toBeNull();
  });
});

describe('AlertDetailScreen, other alerts', () => {
  it('lets a caution be marked expected and offers no revoke for a vault alert', async () => {
    const { services, alert } = setup({
      key: 'contract_upgraded|x',
      kind: 'contract_upgraded',
      level: 'caution',
      facts: {},
    });
    const { onBack } = await show(services, alert.key);
    await fireEvent.press(screen.getByTestId('alert-expected'));
    expect(services.persona.get().alerts.items[0]?.state).toBe('expected');
    expect(onBack).toHaveBeenCalled();
    alertsController(services);
  });

  it('offers Cancel from guardian on a queued withdrawal and signs nothing', async () => {
    const { services, alert } = setup({
      key: 'vault_withdrawal_queued|x',
      kind: 'vault_withdrawal_queued',
      role: 'vault',
      level: 'red',
      facts: {},
    });
    const { onBack } = await show(services, alert.key);
    expect(screen.queryByTestId('alert-revoke')).toBeNull();
    expect(screen.queryByTestId('alert-guardian-sheet')).toBeNull();
    await fireEvent.press(screen.getByText(alertsCopy.vault.cancelGuardian));
    expect(screen.getByText(copy.vault.cancelSheetTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.vault.cancelSheetBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('alert-guardian-ok'));
    expect(onBack).not.toHaveBeenCalled();
    expect(services.persona.get().alerts.items[0]?.state).toBe('open');
    expect(screen.getByText(alertsCopy.detail.markSeen)).toBeOnTheScreen();
  });

  it('says how much a queued withdrawal moves and when it unlocks', async () => {
    const { services, alert } = setup({
      key: 'vault_withdrawal_queued|x',
      kind: 'vault_withdrawal_queued',
      role: 'vault',
      level: 'red',
      nonce: '3',
      facts: {},
    });
    const readyAt = Math.floor(services.clock.now / 1000) + 31 * 3600 + 60;
    jest.mocked(useVaultsSnapshot).mockReturnValue({
      reload: jest.fn(),
      state: {
        status: 'ready',
        snapshot: {
          owned: [
            {
              key: { chainId: BigInt(chainId), safe: alert.address },
              queue: [{ nonce: 3n, value: 2n * 10n ** 18n, to: '0x1', readyAt }],
            },
          ],
          guarded: [],
          network: { name: 'Sepolia', test: true, symbol: 'ETH', decimals: 18 },
        },
      } as unknown as ReturnType<typeof useVaultsSnapshot>['state'],
    });
    await show(services, alert.key);
    expect(screen.getByText(/^2 ETH unlocks in 31 hours\. Not you\?/)).toBeOnTheScreen();
    jest.mocked(useVaultsSnapshot).mockReturnValue({
      reload: jest.fn(),
      state: { status: 'loading' },
    });
  });

  it('offers no guardian cancel on other alerts', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.queryByText(alertsCopy.vault.cancelGuardian)).toBeNull();
  });

  it('says so when the alert is gone', async () => {
    const { services } = setup();
    const { onBack } = await show(services, 'nope');
    expect(screen.getByText(alertsCopy.detail.gone.title)).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.detail.gone.body)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(alertsCopy.detail.gone.back));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('AlertDetailScreen, revoke states', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows the app as "An app" with a short address, and the full address under Details', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.getByText(alertsCopy.detail.canSpend)).toBeOnTheScreen();
    expect(screen.getByTestId('alert-spender')).toHaveTextContent(/An app · 0x5290…9EE7/);
    await fireEvent.press(screen.getByTestId('alert-details'));
    expect(screen.getByText(alert.address)).toBeOnTheScreen();
  });

  it('works: the button reads Revoking... and the primary action cannot be pressed twice', async () => {
    const { services, alert, approvals } = setup();
    approvals.state.set((value) => ({ ...value, revoking: new Set(['k']) }));
    await show(services, alert.key);
    expect(screen.getByText(alertsCopy.detail.revoking)).toBeOnTheScreen();
    expect(screen.getByTestId('alert-revoke')).toHaveProp('accessibilityState', {
      disabled: true,
      busy: true,
    });
  });

  it('climbs the wait: Removing access at 2 s, Waiting for the network at 5 s, choices at 10 s', async () => {
    jest.useFakeTimers();
    const { services, alert, approvals } = setup();
    approvals.state.set((value) => ({ ...value, revoking: new Set(['k']) }));
    const { onOpenActivity } = await show(services, alert.key);
    expect(screen.queryByText(alertsCopy.detail.removing)).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText(alertsCopy.detail.removing)).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.getByText(alertsCopy.detail.waitingNetwork)).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(screen.getByText(alertsCopy.detail.keepWaiting)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(alertsCopy.detail.checkLater));
    expect(onOpenActivity).toHaveBeenCalledTimes(1);
  });

  it('says the account needs a little coin, offers Add, and rests Revoke when the fee cannot be paid', async () => {
    const { services, alert, approvals } = setup();
    const handlers = await show(services, alert.key);
    await act(() => {
      approvals.state.set((value) => ({
        ...value,
        notice: { kind: 'short-of-fee', chainId, shortfall: 1_500_000_000_000_000n },
      }));
    });
    expect(screen.getByTestId('alert-no-gas')).toHaveTextContent(
      /You need a little ETH on Sepolia/,
    );
    expect(screen.getByTestId('alert-revoke')).toHaveProp('accessibilityState', {
      disabled: true,
      busy: false,
    });
    await fireEvent.press(screen.getByText(alertsCopy.detail.noGas.action('ETH')));
    expect(handlers.onAddFunds).toHaveBeenCalledTimes(1);
  });

  it('says Already removed when the chain shows nothing left to revoke', async () => {
    const { services, alert, approvals } = setup();
    approvals.state.set((value) => ({
      ...value,
      chains: value.chains.map((view) => ({ ...view, rows: [] })),
    }));
    await show(services, alert.key);
    expect(await screen.findByText(alertsCopy.detail.alreadyRemoved)).toBeOnTheScreen();
    expect(screen.queryByTestId('alert-revoke')).toBeNull();
  });

  it('confirms Access removed with a link to the transaction once it resolved', async () => {
    const { services, alert } = setup();
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue();
    services.persona.set((persona) => ({
      ...persona,
      alerts: resolveAlert(persona.alerts, alert.key, services.clock.now),
      sent: [
        {
          hash: '0xabc',
          chainId,
          from: testAccount_.address,
          to: spender,
          recipientName: null,
          token: usdc,
          amount: 0n,
          symbol: 'USDC',
          decimals: 0,
          nonce: 1,
          rawTransaction: '0x',
          sentAtMs: 1,
          kind: 'revoke',
          replaces: null,
          status: 'confirmed',
          feePaid: null,
          maxFeePerGas: 1n,
          maxPriorityFeePerGas: 1n,
          gasLimit: 1n,
          l1FeeBuffer: 0n,
        },
      ],
    }));
    await show(services, alert.key);
    expect(screen.getByText(alertsCopy.detail.removed)).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.detail.safeTitle)).toBeOnTheScreen();
    expect(screen.queryByTestId('alert-revoke')).toBeNull();
    await fireEvent.press(screen.getByTestId('alert-tx-link'));
    expect(open).toHaveBeenCalledWith('https://sepolia.etherscan.io/tx/0xabc');
  });

  it('keeps technical data behind a Details row, closed to begin with', async () => {
    const { services, alert } = setup();
    await show(services, alert.key);
    expect(screen.queryByTestId('alert-technical')).toBeNull();
    await fireEvent.press(screen.getByTestId('alert-details'));
    expect(screen.getByTestId('alert-technical')).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.detail.technical.token)).toBeOnTheScreen();
  });

  it('offers to view a new alert that arrives while this one is open', async () => {
    const { services, alert } = setup();
    const { onOpenAlert } = await show(services, alert.key);
    expect(screen.queryByTestId('alert-new')).toBeNull();
    await act(() => {
      services.persona.set((persona) => ({
        ...persona,
        alerts: applyDrafts(
          persona.alerts,
          [draft({ key: 'contract_hacked|11155111|other|', address: usdc, flagId: '9' })],
          services.clock.now,
        ).data,
      }));
    });
    expect(screen.getByText(alertsCopy.newAlert.message)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(alertsCopy.newAlert.view));
    expect(onOpenAlert).toHaveBeenCalledWith('contract_hacked|11155111|other|');
  });
});
