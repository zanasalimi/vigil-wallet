import { fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { alertsCopy } from '../copy/alerts';
import type { NotificationPermission, NotificationsPort } from '../push/port';
import { WalletProvider } from '../wallet/context';
import { AlertSettingsRows } from './AlertSettingsRows';
import { alertsController } from './useAlerts';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

function port(permission: NotificationPermission) {
  const calls: string[] = [];
  const value: NotificationsPort = {
    platform: 'android',
    permission: () => Promise.resolve(permission),
    request: () => {
      calls.push('request');
      return Promise.resolve('granted');
    },
    token: () => Promise.resolve(null),
    openSettings: () => {
      calls.push('settings');
    },
    showAlertNotification: () => Promise.resolve(),
  };
  return { calls, value };
}

async function show(permission: NotificationPermission | null) {
  const services = testServices();
  const fake = port(permission ?? 'ask');
  if (permission !== null) services.alerts.notifications = fake.value;
  await render(
    <WalletProvider services={services}>
      <AlertSettingsRows />
    </WalletProvider>,
  );
  return { services, calls: fake.calls };
}

describe('AlertSettingsRows', () => {
  it('says notifications are on and does nothing when pressed', async () => {
    const { calls } = await show('granted');
    expect(await screen.findByText(alertsCopy.permission.on)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-alert-notifications'));
    expect(calls).toEqual([]);
  });

  it('asks the system while it still will', async () => {
    const { calls } = await show('ask');
    expect(await screen.findByText(alertsCopy.permission.off)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-alert-notifications'));
    expect(calls).toEqual(['request']);
  });

  it('sends the user to system settings once the system will not ask again', async () => {
    const { calls } = await show('settings');
    expect(await screen.findByText(alertsCopy.permission.blocked)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-alert-notifications'));
    expect(calls).toEqual(['settings']);
  });

  it('shows no notification row on a build without notification support', async () => {
    await show(null);
    expect(screen.queryByTestId('settings-alert-notifications')).toBeNull();
  });

  it('reads "Not yet" before the first report from the watcher', async () => {
    await show('granted');
    expect(screen.getByText(alertsCopy.watcher.never)).toBeOnTheScreen();
  });

  it('reads "Up to date" when the watcher is current', async () => {
    const { services } = await show('granted');
    alertsController(services).state.set((value) => ({
      ...value,
      watcher: { status: 'current', lagMs: 1000 },
    }));
    expect(await screen.findByText(alertsCopy.watcher.current)).toBeOnTheScreen();
  });

  it('names the lag in minutes when the watcher is late', async () => {
    const { services } = await show('granted');
    alertsController(services).state.set((value) => ({
      ...value,
      watcher: { status: 'late', lagMs: 5 * 60_000 },
    }));
    expect(await screen.findByText(alertsCopy.watcher.behind('5 min'))).toBeOnTheScreen();
  });
});
