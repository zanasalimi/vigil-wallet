import { act, fireEvent, render, screen } from '@testing-library/react-native';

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
  it('shows both alert switches on once the system allows notifications', async () => {
    const { calls } = await show('granted');
    expect(await screen.findByTestId('settings-hack-alerts')).toBeChecked();
    expect(screen.getByTestId('settings-activity-alerts')).toBeChecked();
    expect(screen.getByText(alertsCopy.permission.hackSubtitle)).toBeOnTheScreen();
    expect(calls).toEqual([]);
  });

  it('disables both switches until the system has answered, instead of showing them off', async () => {
    const services = testServices();
    let answer: (value: NotificationPermission) => void = () => undefined;
    services.alerts.notifications = {
      ...port('granted').value,
      permission: () =>
        new Promise<NotificationPermission>((resolve) => {
          answer = resolve;
        }),
    };
    await render(
      <WalletProvider services={services}>
        <AlertSettingsRows />
      </WalletProvider>,
    );
    expect(screen.getByTestId('settings-hack-alerts')).toBeDisabled();
    expect(screen.getByTestId('settings-activity-alerts')).toBeDisabled();
    await act(async () => {
      answer('granted');
      await Promise.resolve();
    });
    expect(await screen.findByTestId('settings-hack-alerts')).toBeEnabled();
    expect(screen.getByTestId('settings-hack-alerts')).toBeChecked();
    expect(screen.getByTestId('settings-activity-alerts')).toBeChecked();
  });

  it('turning a switch on asks the system while it still will', async () => {
    const { calls } = await show('ask');
    expect(await screen.findByTestId('settings-hack-alerts')).not.toBeChecked();
    await fireEvent(screen.getByTestId('settings-activity-alerts'), 'checkedChange', true);
    expect(calls).toEqual(['request']);
  });

  it('turning a switch off is its own choice: nothing is asked and the other stays on', async () => {
    const { calls, services } = await show('granted');
    await fireEvent(await screen.findByTestId('settings-hack-alerts'), 'checkedChange', false);
    expect(calls).toEqual([]);
    expect(services.alerts.install.get().notify).toEqual({ hack: false, activity: true });
    expect(screen.getByTestId('settings-hack-alerts')).not.toBeChecked();
    expect(screen.getByTestId('settings-activity-alerts')).toBeChecked();
  });

  it('turning one back on needs no second permission prompt', async () => {
    const { calls, services } = await show('granted');
    await fireEvent(await screen.findByTestId('settings-hack-alerts'), 'checkedChange', false);
    await fireEvent(screen.getByTestId('settings-hack-alerts'), 'checkedChange', true);
    expect(calls).toEqual([]);
    expect(services.alerts.install.get().notify.hack).toBe(true);
  });

  it('sends the user to system settings once the system will not ask again', async () => {
    const { calls } = await show('settings');
    expect(await screen.findByText(alertsCopy.permission.blocked)).toBeOnTheScreen();
    await fireEvent(screen.getByTestId('settings-hack-alerts'), 'checkedChange', true);
    expect(calls).toEqual(['settings']);
  });

  it('shows no alert switch on a build without notification support', async () => {
    await show(null);
    expect(screen.queryByTestId('settings-hack-alerts')).toBeNull();
    expect(screen.queryByTestId('settings-activity-alerts')).toBeNull();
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

  it('counts a long silence in days, not in minutes', async () => {
    const { services } = await show('granted');
    alertsController(services).state.set((value) => ({
      ...value,
      watcher: { status: 'late', lagMs: 76_254 * 60_000 },
    }));
    expect(await screen.findByText(alertsCopy.watcher.behind('52 days'))).toBeOnTheScreen();
  });
});
