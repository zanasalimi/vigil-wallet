import { fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { alertsCopy } from '../copy/alerts';
import type { NotificationsPort } from '../push/port';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { AlertBanners } from './AlertBanners';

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

async function show(services: WalletServices) {
  const handlers = { onReviewApprovals: jest.fn() };
  await render(
    <WalletProvider services={services}>
      <AlertBanners {...handlers} />
    </WalletProvider>,
  );
  return handlers;
}

describe('AlertBanners', () => {
  it('shows nothing when notifications are on and nothing is wrong', async () => {
    const services = testServices();
    services.alerts.notifications = port('granted');
    await show(services);
    expect(screen.queryByTestId('banner-permission')).toBeNull();
  });

  it('lays its banners out in the shared stack, 14 apart, without buzzing again', async () => {
    const services = testServices();
    services.alerts.notifications = port('ask');
    await show(services);
    expect(await screen.findByTestId('banner-permission')).toBeOnTheScreen();
    expect(screen.getByTestId('banner-stack')).toHaveStyle({ gap: 14 });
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
