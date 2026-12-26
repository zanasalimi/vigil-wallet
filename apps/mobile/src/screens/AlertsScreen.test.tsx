import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { applyDrafts, acknowledge, markExpected } from '../alerts/state';
import { emptyAlerts, type AlertDraft, type AlertsData } from '../alerts/types';
import { alertsController } from '../alerts/useAlerts';
import { approvalsController } from '../approvals/useApprovals';
import type { ApprovalRow } from '../approvals/rows';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { prePromptCopy } from '../copy/approvals';
import { componentCopy } from '../copy/components';
import type { NotificationPermission, NotificationsPort } from '../push/port';
import { protectionCopy } from '../copy/protection';
import { createProtectionSource, setProtectionSource } from '../protection/source';
import type { ProtectionStatus } from '../protection/status';
import { ownerBook, safeA } from '../../test/fakes/adapter';
import { testAccount, testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { readExposure } from '../alerts/exposure';
import { useVaultsSnapshot } from '../vaultbook/context';
import { AlertsScreen } from './AlertsScreen';

jest.mock('../signing/coreLimit', () => ({ coreIsBroadGrant: () => false }));

// A pull is a gesture the test renderer cannot make; the stub hands the refresh to a button.
jest.mock('../components/PullToRefresh', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    PullToRefresh: ({
      onRefresh,
      children,
    }: {
      onRefresh: () => void;
      children: import('react').ReactNode;
    }) =>
      react.createElement(
        native.View,
        null,
        react.createElement(native.Pressable, { testID: 'pull-refresh', onPress: onRefresh }),
        children,
      ),
  };
});

// The list reads what each hack alert puts at risk; a test that cares sets the answer.
jest.mock('../alerts/exposure', () => ({
  ...jest.requireActual<typeof import('../alerts/exposure')>('../alerts/exposure'),
  chainExposureDeps: jest.fn(() => ({})),
  readExposure: jest.fn(() => Promise.reject(new Error('not read'))),
}));

jest.mock('../vaultbook/context', () => ({
  useVaultsSnapshot: jest.fn(() => ({ state: { status: 'loading' }, reload: jest.fn() })),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const hacked: AlertDraft = {
  key: 'contract_hacked|1|0x52|',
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
};
const upgraded: AlertDraft = {
  ...hacked,
  key: 'contract_upgraded|1|0x52|',
  kind: 'contract_upgraded',
  level: 'caution',
  flagId: '2',
};

const status = (overrides: Partial<ProtectionStatus>): ProtectionStatus => ({
  level: 'protected',
  reasons: [],
  notices: [],
  checkedAtMs: 1,
  ...overrides,
});

function seed(
  services: WalletServices & { clock: { now: number } },
  build: (data: AlertsData, now: number) => AlertsData,
) {
  services.persona.set((persona) => ({
    ...persona,
    alerts: build(emptyAlerts, services.clock.now),
  }));
  alertsController(services).match();
}

function notificationsAt(
  permission: NotificationPermission,
  openSettings: () => void = jest.fn(),
): NotificationsPort {
  return {
    platform: 'android',
    permission: () => Promise.resolve(permission),
    request: () => Promise.resolve('granted'),
    token: () => Promise.resolve(null),
    openSettings,
    showAlertNotification: () => Promise.resolve(),
  };
}

async function show(services: WalletServices) {
  const handlers = {
    onOpenAlert: jest.fn(),
    onReviewApprovals: jest.fn(),
    onOpenSettings: jest.fn(),
    onOpenActivity: jest.fn(),
    onBack: jest.fn(),
  };
  await render(
    <WalletProvider services={services}>
      <AlertsScreen account={{ ...testAccount, name: 'Account 1' }} {...handlers} />
    </WalletProvider>,
  );
  return handlers;
}

afterEach(() => {
  setProtectionSource(createProtectionSource());
  Platform.OS = 'ios';
  jest.useRealTimers();
});

describe('AlertsScreen header', () => {
  // The kit's frame leaves the left of the bar empty; a screen pushed from Home still needs a way out.
  it('has a back button that returns to the previous screen', async () => {
    const handlers = await show(testServices());
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(handlers.onBack).toHaveBeenCalledTimes(1);
  });

  it('says Checking until the core has said otherwise, never Protected', async () => {
    await show(testServices());
    expect(screen.getAllByText('Checking...').length).toBeGreaterThan(0);
    expect(screen.queryByText('Protected')).toBeNull();
  });

  // A negative margin on the first thing in a scroll view is clipped, so the header never uses one.
  it('keeps the header inside its own box, with 14 between its lines', async () => {
    await show(testServices());
    const style = StyleSheet.flatten(
      screen.getByTestId('alerts-header').props['style'] as StyleProp<ViewStyle>,
    );
    expect(style?.marginTop ?? 0).toBeGreaterThanOrEqual(0);
    expect(style?.gap).toBe(14);
  });

  it('leaves the wallet chip out: the status line names the wallets it watches', async () => {
    setProtectionSource(createProtectionSource(status({})));
    await show(testServices());
    expect(screen.queryByTestId('wallet-title-chip')).toBeNull();
    expect(screen.getByTestId('alerts-status-text')).toHaveTextContent(/^Watching Main · checked /);
  });

  it('shows the protection status in one row', async () => {
    setProtectionSource(createProtectionSource(status({})));
    await show(testServices());
    expect(screen.getByTestId('alerts-status-text')).toHaveTextContent(/^Watching /);
  });

  it('says a limited state once, in the banner, and not again in the status row', async () => {
    setProtectionSource(
      createProtectionSource(
        status({ level: 'limited', reasons: [{ reason: 'watcher_behind', chainId: null }] }),
      ),
    );
    await show(testServices());
    expect(screen.getByTestId('alerts-protection-banner')).toBeOnTheScreen();
    expect(screen.queryByTestId('alerts-status')).toBeNull();
    expect(screen.getAllByText('Alerts may be late')).toHaveLength(1);
  });

  it('shows the delay note under the status on iPhone, and not on Android', async () => {
    const withNotice = status({ notices: ['ios_wakes_best_effort'] });
    setProtectionSource(createProtectionSource(withNotice));
    Platform.OS = 'ios';
    await show(testServices());
    expect(screen.getByText(alertsCopy.delayNote.title)).toBeOnTheScreen();
  });

  it('shows no delay note on Android', async () => {
    setProtectionSource(createProtectionSource(status({ notices: ['ios_wakes_best_effort'] })));
    Platform.OS = 'android';
    await show(testServices());
    expect(screen.queryByText(alertsCopy.delayNote.title)).toBeNull();
  });
});

const hackedRow: ApprovalRow = {
  key: '1|erc20|0xdac17f958d2ee523a2206206994597c13d831ec7|0x52908400098527886e0f7030069857d2e4169ee7|',
  chainId: 1,
  token: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
  spender: '0x52908400098527886E0F7030069857D2E4169EE7',
  standard: 'erc20',
  tokenId: null,
  amount: 2n ** 255n,
  confirmed: true,
  revocable: true,
  tokenListed: true,
  approvedAtMs: null,
  risk: { level: 'red', badge: 'hacked', reasons: [] },
  symbol: 'USDT',
  decimals: 6,
};

function withApprovals(services: WalletServices, rows: ApprovalRow[]) {
  const approvals = approvalsController(services, { ...testAccount, name: 'Account 1' });
  jest.spyOn(approvals, 'load').mockResolvedValue();
  approvals.state.set((value) => ({
    ...value,
    chains: [
      {
        chainId: 1,
        name: 'Ethereum',
        status: 'ready',
        rows,
        cached: false,
        riskComplete: true,
        updatedAtMs: 1,
      },
    ],
  }));
  return approvals;
}

describe('AlertsScreen card actions', () => {
  afterEach(() => {
    jest.mocked(readExposure).mockImplementation(() => Promise.reject(new Error('not read')));
  });

  it('says what the hack puts at risk and what the button does', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    withApprovals(services, [hackedRow]);
    jest.mocked(readExposure).mockResolvedValue({
      items: [
        {
          record: {
            token: hackedRow.token,
            spender: hackedRow.spender,
            standard: 'erc20',
            amount: hackedRow.amount,
            tokenId: null,
            blockNumber: 1n,
            approvedAtMs: null,
            tokenListed: true,
          },
          confirmation: { kind: 'active', amount: hackedRow.amount },
          exposed: 2_950_000_000n,
        },
      ],
      live: true,
      unknown: false,
    });
    await show(services);
    expect(await screen.findByText(alertsCopy.red.bodyRevoke('2,950', 'USDT'))).toBeOnTheScreen();
  });

  it('keeps to plain words when the amount cannot be read', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    withApprovals(services, [hackedRow]);
    await show(services);
    expect(screen.getByText(alertsCopy.red.bodyRevokeUnknown)).toBeOnTheScreen();
  });

  it('puts Revoke · one tap on a hack card and starts the same signer review', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    const approvals = withApprovals(services, [hackedRow]);
    const revoke = jest.spyOn(approvals, 'revoke').mockResolvedValue();
    await show(services);
    await fireEvent.press(screen.getByText(alertsCopy.revokeOneTap));
    expect(revoke).toHaveBeenCalledWith(hackedRow);
  });

  it('offers no revoke button when the app holds no approval to revoke', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    withApprovals(services, []);
    await show(services);
    expect(screen.queryByText(alertsCopy.revokeOneTap)).toBeNull();
  });

  it('opens the detail when the revoke is refused, which explains why', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    const approvals = withApprovals(services, [hackedRow]);
    jest.spyOn(approvals, 'revoke').mockImplementation(() => {
      approvals.state.set((value) => ({ ...value, notice: { kind: 'revoke-failed' } }));
      return Promise.resolve();
    });
    const handlers = await show(services);
    await fireEvent.press(screen.getByText(alertsCopy.revokeOneTap));
    expect(handlers.onOpenAlert).toHaveBeenCalledWith(hacked.key);
  });

  it('says how much a queued withdrawal moves and when it unlocks', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    const queued: AlertDraft = {
      ...hacked,
      key: 'vault_withdrawal_queued|x',
      kind: 'vault_withdrawal_queued',
      role: 'vault',
      nonce: '3',
      facts: {},
    };
    seed(services, (data, now) => applyDrafts(data, [queued], now).data);
    withApprovals(services, []);
    const readyAt = Math.floor(services.clock.now / 1000) + 31 * 3600 + 60;
    jest.mocked(useVaultsSnapshot).mockReturnValue({
      reload: jest.fn(),
      state: {
        status: 'ready',
        snapshot: {
          owned: [
            {
              key: { chainId: 1n, safe: queued.address },
              queue: [{ nonce: 3n, value: 2n * 10n ** 18n, to: '0x1', readyAt }],
            },
          ],
          guarded: [],
          network: { name: 'Ethereum', test: false, symbol: 'ETH', decimals: 18 },
        },
      } as unknown as ReturnType<typeof useVaultsSnapshot>['state'],
    });
    await show(services);
    expect(screen.getByText(/^2 ETH unlocks in 31 hours\. Not you\?/)).toBeOnTheScreen();
    jest.mocked(useVaultsSnapshot).mockReturnValue({
      reload: jest.fn(),
      state: { status: 'loading' },
    });
  });

  it('names the vault from the saved book while the first read is still running', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    services.book.store.set({ status: 'ok', book: ownerBook });
    const changed: AlertDraft = {
      ...hacked,
      key: 'vault_config_changed|x',
      kind: 'vault_config_changed',
      role: 'vault',
      chainId: 84532,
      address: safeA,
      facts: {},
    };
    seed(services, (data, now) => applyDrafts(data, [changed], now).data);
    withApprovals(services, []);
    await show(services);
    expect(screen.getByText(/Savings on Base Sepolia/)).toBeOnTheScreen();
  });

  it('names the vault from the last good read when the newest read failed', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    const changed: AlertDraft = {
      ...hacked,
      key: 'vault_config_changed|x',
      kind: 'vault_config_changed',
      role: 'vault',
      facts: {},
    };
    seed(services, (data, now) => applyDrafts(data, [changed], now).data);
    withApprovals(services, []);
    jest.mocked(useVaultsSnapshot).mockReturnValue({
      reload: jest.fn(),
      state: {
        status: 'error',
        reason: 'unavailable',
        last: {
          owned: [{ key: { chainId: 1n, safe: changed.address }, name: 'Savings', queue: [] }],
          guarded: [],
          network: { name: 'Ethereum', test: false, symbol: 'ETH', decimals: 18 },
        },
      } as unknown as ReturnType<typeof useVaultsSnapshot>['state'],
    });
    await show(services);
    expect(screen.getByText(/Savings on Ethereum/)).toBeOnTheScreen();
    jest.mocked(useVaultsSnapshot).mockReturnValue({
      reload: jest.fn(),
      state: { status: 'loading' },
    });
  });

  it('shows Cancel from guardian on a queued withdrawal and signs nothing', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    const queued: AlertDraft = {
      ...hacked,
      key: 'vault_withdrawal_queued|x',
      kind: 'vault_withdrawal_queued',
      role: 'vault',
      facts: {},
    };
    seed(services, (data, now) => applyDrafts(data, [queued], now).data);
    withApprovals(services, []);
    await show(services);
    await fireEvent.press(screen.getByText(alertsCopy.vault.cancelGuardian));
    expect(screen.getByText(copy.vault.cancelSheetBody)).toBeOnTheScreen();
  });
});

const unlimitedDraft: AlertDraft = {
  key: 'unlimited_approval|1|0x52908400098527886e0f7030069857d2e4169ee7|0xdac17f958d2ee523a2206206994597c13d831ec7',
  kind: 'unlimited_approval',
  level: 'caution',
  chainId: 1,
  address: '0x52908400098527886E0F7030069857D2E4169EE7',
  role: 'spender',
  nonce: '',
  token: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
  flagId: '',
  blockNumber: 1n,
  facts: {},
  count: 1,
};

describe('AlertsScreen unlimited approval', () => {
  it('says who can spend all of which token, and offers to choose a limit when nothing suggests one', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [unlimitedDraft], now).data);
    withApprovals(services, [hackedRow]);
    await show(services);
    expect(screen.getByText(alertsCopy.unlimited.title)).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.unlimited.body('0x5290…9EE7', 'USDT'))).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.unlimited.chooseLimit)).toBeOnTheScreen();
  });

  it('opens the limit sheet to pick an amount, and signs nothing until one is chosen', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [unlimitedDraft], now).data);
    const approvals = withApprovals(services, [hackedRow]);
    const limit = jest.spyOn(approvals, 'limit').mockResolvedValue();
    await show(services);
    await fireEvent.press(screen.getByText(alertsCopy.unlimited.chooseLimit));
    expect(screen.getByTestId('limit-sheet')).toBeOnTheScreen();
    expect(limit).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('limit-amount'), '25');
    await fireEvent.press(screen.getByTestId('limit-continue'));
    expect(limit).toHaveBeenCalledWith(hackedRow, 25_000_000n);
  });

  it('offers no button when the approval is not in the list the app read', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [unlimitedDraft], now).data);
    withApprovals(services, []);
    await show(services);
    expect(screen.queryByText(alertsCopy.unlimited.chooseLimit)).toBeNull();
  });

  it('says it could not limit, and that nothing changed', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [unlimitedDraft], now).data);
    const approvals = withApprovals(services, [hackedRow]);
    approvals.state.set((value) => ({ ...value, notice: { kind: 'limit-failed' } }));
    await show(services);
    expect(screen.getByTestId('alerts-limit-failed')).toHaveTextContent(/Nothing changed/);
  });

  it('toasts Approved with the app, amount and logo once the limit is sent', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [unlimitedDraft], now).data);
    const approvals = withApprovals(services, [hackedRow]);
    approvals.state.set((value) => ({
      ...value,
      notice: {
        kind: 'limited',
        spender: hackedRow.spender,
        symbol: 'USDT',
        amount: 500_000_000n,
        decimals: 6,
        chainId: 1,
        token: hackedRow.token,
      },
    }));
    await show(services);
    expect(screen.getByText(alertsCopy.unlimited.toastCaption)).toBeOnTheScreen();
    expect(screen.getByText('0x5290…9EE7 · up to 500 USDT')).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.unlimited.toastDone)).toBeOnTheScreen();
    expect(screen.getByTestId('toast-logo')).toBeOnTheScreen();
  });
});

describe('AlertsScreen header and segments', () => {
  it('says how many alerts need you in the pill, and All clear when none do', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    await show(services);
    expect(screen.getByTestId('alerts-pill')).toHaveTextContent(alertsCopy.pill.needsYou(1));
  });

  it('uses the plural verb in the pill for more than one alert', () => {
    expect(alertsCopy.pill.needsYou(1)).toBe('1 needs you');
    expect(alertsCopy.pill.needsYou(7)).toBe('7 need you');
  });

  it('reads All clear when nothing is open', async () => {
    setProtectionSource(createProtectionSource(status({})));
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '0' }));
    await show(services);
    expect(screen.getByTestId('alerts-pill')).toHaveTextContent(alertsCopy.pill.clear);
  });

  it.each([
    ['limited', protectionCopy.pill.limited],
    ['offline', protectionCopy.pill.offline],
    ['checking', protectionCopy.pill.checking],
  ] as const)('never reads All clear while protection is %s', async (level, words) => {
    setProtectionSource(
      createProtectionSource(
        status({
          level,
          reasons: level === 'limited' ? [{ reason: 'watcher_behind', chainId: null }] : [],
        }),
      ),
    );
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '0' }));
    await show(services);
    const pill = screen.getByTestId('alerts-pill');
    expect(pill).toHaveTextContent(words);
    expect(pill).not.toHaveTextContent(alertsCopy.pill.clear);
  });

  it('opens Settings from the gear', async () => {
    const handlers = await show(testServices());
    await fireEvent.press(screen.getByTestId('alerts-settings'));
    expect(handlers.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('offers All, Security and Activity, and Activity hides the alerts', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    await show(services);
    for (const key of ['all', 'security', 'activity'] as const) {
      expect(screen.getByText(alertsCopy.tabs[key])).toBeOnTheScreen();
    }
    await fireEvent.press(screen.getByTestId('alerts-tab-activity'));
    expect(screen.queryByTestId(`alert-card-${hacked.key}`)).toBeNull();
    expect(screen.getByTestId('alerts-activity-empty')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('alerts-tab-security'));
    expect(screen.getByTestId(`alert-card-${hacked.key}`)).toBeOnTheScreen();
  });

  it('writes the age as the card has room for it', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    await show(services);
    expect(screen.getByText('now')).toBeOnTheScreen();
  });
});

describe('AlertsScreen list', () => {
  it('says All quiet, with what to expect, when there is nothing', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '0' }));
    await show(services);
    expect(screen.getByTestId('alerts-empty')).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.empty.title)).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.empty.body)).toBeOnTheScreen();
  });

  it('lists open alerts first, red before caution, with the seen ones after under a header', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '2' }));
    seed(services, (data, now) => {
      const applied = applyDrafts(data, [upgraded, hacked], now).data;
      return acknowledge(applied, upgraded.key, now);
    });
    await show(services);
    const cards = screen.getAllByTestId(/^alert-card-/);
    expect(cards.map((card) => String(card.props['testID']))).toEqual([
      `alert-card-${hacked.key}`,
      `alert-card-${upgraded.key}`,
    ]);
    expect(screen.getByText(alertsCopy.seenHeader)).toBeOnTheScreen();
  });

  it('shows four changes of one vault as one card that says how many times', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '4' }));
    const changes = ['1', '2', '3', '4'].map((nonce): AlertDraft => ({
      ...hacked,
      key: `vault_config_changed|1|0xv|${nonce}`,
      kind: 'vault_config_changed',
      role: 'vault',
      address: '0x1111111111111111111111111111111111111111',
      nonce,
    }));
    seed(services, (data, now) => applyDrafts(data, changes, now).data);
    await show(services);
    expect(screen.getAllByTestId(/^alert-card-/)).toHaveLength(1);
    expect(screen.getAllByText(alertsCopy.vault.configTitle)).toHaveLength(1);
  });

  it('opens the alert from a tap anywhere on its card', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    const handlers = await show(services);
    await fireEvent.press(screen.getByText(alertsCopy.red.bodyUnknown));
    expect(handlers.onOpenAlert).toHaveBeenCalledWith(hacked.key);
  });

  it('keeps an expected alert under Seen and undoes it', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) =>
      markExpected(applyDrafts(data, [upgraded], now).data, upgraded.key, now),
    );
    await show(services);
    expect(screen.getByText(/^Expected until /)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId(`alert-undo-${upgraded.key}`));
    expect(
      services.persona.get().alerts.items.find((item) => item.key === upgraded.key)?.state,
    ).toBe('open');
  });

  it('refreshes on pull', async () => {
    const services = testServices();
    const controller = alertsController(services);
    const refresh = jest.spyOn(controller, 'refresh').mockResolvedValue();
    await show(services);
    await fireEvent.press(screen.getByTestId('pull-refresh'));
    expect(refresh).toHaveBeenCalledWith('pull');
  });
});

describe('AlertsScreen loading, error and offline', () => {
  it('shows skeleton cards while the first load runs, then words at 2 s and Try again at 10 s', async () => {
    jest.useFakeTimers();
    const services = testServices();
    const controller = alertsController(services);
    const refresh = jest.spyOn(controller, 'refresh').mockResolvedValue();
    controller.state.set((value) => ({ ...value, checking: true, loaded: false }));
    await show(services);
    expect(screen.getByTestId('alerts-loading')).toBeOnTheScreen();
    expect(screen.queryByText(alertsCopy.slow.loading)).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(2100);
    });
    expect(screen.getByText(alertsCopy.slow.loading)).toBeOnTheScreen();
    await act(() => {
      jest.advanceTimersByTime(8000);
    });
    await fireEvent.press(screen.getByText(componentCopy.slowOp.tryAgain));
    expect(refresh).toHaveBeenCalledWith('pull');
  }, 15_000);

  it('says it could not load, with Try again, never "All quiet", when the first fetch fails', async () => {
    const services = testServices();
    alertsController(services).state.set((value) => ({ ...value, feed: 'cant-check' }));
    await show(services);
    expect(screen.getByTestId('alerts-error')).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.loadError.message)).toBeOnTheScreen();
    expect(screen.queryByTestId('alerts-empty')).toBeNull();
  });

  it('keeps the cached alerts offline, with their age, and reads Offline in the pill', async () => {
    const services = testServices();
    services.connectivity.set({ offline: true });
    setProtectionSource(
      createProtectionSource(
        status({ level: 'offline', reasons: [{ reason: 'no_network', chainId: null }] }),
      ),
    );
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    alertsController(services).state.set((value) => ({
      ...value,
      loaded: true,
      lastCheckedMs: services.clock.now - 300_000,
    }));
    await show(services);
    expect(screen.getByText('Offline')).toBeOnTheScreen();
    expect(screen.getByTestId(`alert-card-${hacked.key}`)).toBeOnTheScreen();
    expect(screen.queryByText(/^Updated /)).toBeNull();
  });

  it('renders the same tree for either persona', async () => {
    const first = testServices();
    const second = testServices();
    await show(first);
    const words = () =>
      screen.queryAllByText(/.+/).map((node) => node.props['children'] as unknown);
    const one = words();
    await screen.unmount();
    await show(second);
    expect(words()).toEqual(one);
  });
});

describe('AlertsScreen notifications', () => {
  it('explains first when notifications are not decided, and lets the person say Not now', async () => {
    const services = testServices();
    services.alerts.notifications = notificationsAt('ask');
    await show(services);
    expect(await screen.findByText(prePromptCopy.title)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(prePromptCopy.notNow));
    expect(screen.getByTestId('alerts-notifications-banner')).toBeOnTheScreen();
  });

  it('shows the permission state inline, with Open settings, when the system will not ask again', async () => {
    const services = testServices();
    const openSettings = jest.fn();
    services.alerts.notifications = notificationsAt('settings', openSettings);
    await show(services);
    expect(await screen.findByTestId('alerts-permission')).toBeOnTheScreen();
    expect(screen.queryByText(prePromptCopy.title)).toBeNull();
    await fireEvent.press(screen.getByText(componentCopy.permission.notificationsDenied.action));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('shows no permission prompt when notifications are on', async () => {
    const services = testServices();
    services.alerts.notifications = notificationsAt('granted');
    await show(services);
    expect(screen.queryByTestId('alerts-permission')).toBeNull();
    expect(screen.queryByText(prePromptCopy.title)).toBeNull();
  });

  it('shows the one protection banner with its action when protection is limited', async () => {
    setProtectionSource(
      createProtectionSource(
        status({ level: 'limited', reasons: [{ reason: 'backend_unreachable', chainId: null }] }),
      ),
    );
    const services = testServices();
    const refresh = jest.spyOn(alertsController(services), 'refresh').mockResolvedValue();
    await show(services);
    await fireEvent.press(screen.getByText('Try again'));
    expect(refresh).toHaveBeenCalledWith('pull');
  });
});
