import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { applyDrafts, acknowledge, markExpected } from '../alerts/state';
import { emptyAlerts, type AlertDraft, type AlertsData } from '../alerts/types';
import { alertsController } from '../alerts/useAlerts';
import { alertsCopy } from '../copy/alerts';
import { prePromptCopy } from '../copy/approvals';
import { componentCopy } from '../copy/components';
import type { NotificationPermission, NotificationsPort } from '../push/port';
import { createProtectionSource, setProtectionSource } from '../protection/source';
import type { ProtectionStatus } from '../protection/status';
import { testAccount, testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { AlertsScreen } from './AlertsScreen';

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
    onBack: jest.fn(),
    onOpenAlert: jest.fn(),
    onReviewApprovals: jest.fn(),
    onOpenSettings: jest.fn(),
    onOpenActivity: jest.fn(),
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
  it('says Checking until the core has said otherwise, never Protected', async () => {
    await show(testServices());
    expect(screen.getByText('Checking...')).toBeOnTheScreen();
    expect(screen.queryByText('Protected')).toBeNull();
  });

  it('shows the protection status in one row', async () => {
    setProtectionSource(createProtectionSource(status({})));
    await show(testServices());
    expect(screen.getByText('Protected')).toBeOnTheScreen();
  });

  it('adds the reason when protection is limited', async () => {
    setProtectionSource(
      createProtectionSource(
        status({ level: 'limited', reasons: [{ reason: 'backend_unreachable', chainId: null }] }),
      ),
    );
    await show(testServices());
    expect(screen.getByTestId('alerts-status-reason')).toHaveTextContent('Limited protection');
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

  it('goes back', async () => {
    const handlers = await show(testServices());
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(handlers.onBack).toHaveBeenCalledTimes(1);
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

  it('reads All clear when nothing is open', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '0' }));
    await show(services);
    expect(screen.getByTestId('alerts-pill')).toHaveTextContent(alertsCopy.pill.clear);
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
  });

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
    expect(screen.getByText(/^Updated 5 min ago/)).toBeOnTheScreen();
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
