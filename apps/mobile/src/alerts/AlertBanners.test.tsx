import { fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { alertsCopy } from '../copy/alerts';
import type { NotificationsPort } from '../push/port';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { AlertBanners } from './AlertBanners';
import { alertsController } from './useAlerts';
import { applyDrafts } from './state';
import { emptyAlerts } from './types';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

function port(
  permission: 'granted' | 'ask' | 'settings',
  afterAsk = permission,
): NotificationsPort & {
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    platform: 'android',
    permission: () => Promise.resolve(permission),
    request: () => {
      calls.push('request');
      return Promise.resolve(afterAsk);
    },
    token: () => Promise.resolve(null),
    openSettings: () => {
      calls.push('settings');
    },
    showAlertNotification: () => Promise.resolve(),
  };
}

function withRed(services: WalletServices) {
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
      1,
    ).data,
  }));
  // The controller derives its counts from the persona it is bound to.
  alertsController(services).match();
}

async function show(services: WalletServices, surface: 'home' | 'alerts' = 'home') {
  const handlers = { onOpenAlerts: jest.fn(), onReviewApprovals: jest.fn() };
  await render(
    <WalletProvider services={services}>
      <AlertBanners surface={surface} {...handlers} />
    </WalletProvider>,
  );
  return handlers;
}

describe('AlertBanners', () => {
  it('shows nothing when notifications are on and nothing is wrong', async () => {
    const services = testServices();
    services.alerts.notifications = port('granted');
    await show(services);
    expect(screen.queryByTestId('alert-banner-danger')).toBeNull();
    expect(screen.queryByTestId('alert-banner-permission')).toBeNull();
  });

  it('puts a danger banner on Home while a red alert is open and opens the alerts', async () => {
    const services = testServices();
    services.alerts.notifications = port('granted');
    withRed(services);
    const handlers = await show(services);
    expect(screen.getByText(alertsCopy.banner.title(1))).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('alert-banner-danger'));
    expect(handlers.onOpenAlerts).toHaveBeenCalledTimes(1);
  });

  it('asks for permission through the rationale sheet, then re-checks', async () => {
    const services = testServices();
    const notifications = port('ask', 'granted');
    services.alerts.notifications = notifications;
    await show(services);
    await fireEvent.press(
      await screen.findByRole('button', { name: new RegExp(alertsCopy.permission.turnOn) }),
    );
    expect(screen.getByText(alertsCopy.permission.sheetTitle)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: alertsCopy.permission.turnOn }));
    expect(notifications.calls).toEqual(['request']);
  });

  it('stays open and explains when the system prompt is refused', async () => {
    const services = testServices();
    const notifications = port('ask', 'settings');
    services.alerts.notifications = notifications;
    await show(services);
    await fireEvent.press(
      await screen.findByRole('button', { name: new RegExp(alertsCopy.permission.turnOn) }),
    );
    await fireEvent.press(screen.getByRole('button', { name: alertsCopy.permission.turnOn }));
    expect(await screen.findByText(alertsCopy.permission.blocked)).toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: alertsCopy.permission.openSettings }),
    ).toBeOnTheScreen();
  });

  it('points to system settings once the system will not ask again', async () => {
    const services = testServices();
    const notifications = port('settings');
    services.alerts.notifications = notifications;
    await show(services);
    await fireEvent.press(
      await screen.findByRole('button', { name: new RegExp(alertsCopy.permission.turnOn) }),
    );
    expect(screen.getByText(alertsCopy.permission.blocked)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: alertsCopy.permission.openSettings }));
    expect(notifications.calls).toEqual(['settings']);
  });

  it('closes the rationale with Not now and asks nothing', async () => {
    const services = testServices();
    const notifications = port('ask');
    services.alerts.notifications = notifications;
    await show(services);
    await fireEvent.press(
      await screen.findByRole('button', { name: new RegExp(alertsCopy.permission.turnOn) }),
    );
    await fireEvent.press(screen.getByRole('button', { name: alertsCopy.permission.notNow }));
    expect(notifications.calls).toEqual([]);
  });
});
