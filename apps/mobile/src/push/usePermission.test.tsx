import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { NotificationPermission, NotificationsPort } from './port';
import { useNotificationPermission } from './usePermission';

function port(afterAsk: NotificationPermission) {
  let current: NotificationPermission = 'ask';
  const value: NotificationsPort = {
    platform: 'ios',
    permission: () => Promise.resolve(current),
    request: () => {
      current = afterAsk;
      return Promise.resolve(current);
    },
    token: () => Promise.resolve('ExponentPushToken[abc]'),
    openSettings: () => undefined,
    showAlertNotification: () => Promise.resolve(),
  };
  return value;
}

let turnOn: () => Promise<NotificationPermission> = () => Promise.resolve('ask');

function Probe() {
  const state = useNotificationPermission();
  turnOn = state.turnOn;
  return (
    <>
      <Text testID="permission">{state.permission}</Text>
      <Text testID="checked">{String(state.checked)}</Text>
    </>
  );
}

async function mount(notifications: NotificationsPort | null) {
  const services = testServices();
  services.alerts.notifications = notifications;
  const registerPush = jest.spyOn(services.backend, 'registerPush').mockResolvedValue({ ok: true });
  await render(
    <WalletProvider services={services}>
      <Probe />
    </WalletProvider>,
  );
  return registerPush;
}

describe('useNotificationPermission', () => {
  it('is unsupported without a notification service', async () => {
    await mount(null);
    expect(screen.getByTestId('permission')).toHaveTextContent('unsupported');
    await expect(turnOn()).resolves.toBe('unsupported');
  });

  it('says the permission is not read yet until the system answers, so no banner is guessed', async () => {
    let answer: (value: NotificationPermission) => void = () => undefined;
    const slow: NotificationsPort = {
      ...port('granted'),
      permission: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    };
    await mount(slow);
    expect(screen.getByTestId('checked')).toHaveTextContent('false');
    await act(async () => {
      answer('granted');
      await Promise.resolve();
    });
    expect(screen.getByTestId('checked')).toHaveTextContent('true');
    expect(screen.getByTestId('permission')).toHaveTextContent('granted');
  });

  it('counts as read at once without a notification service', async () => {
    await mount(null);
    expect(screen.getByTestId('checked')).toHaveTextContent('true');
  });

  it('registers no token before the user opts in', async () => {
    const registerPush = await mount(port('granted'));
    expect(registerPush).not.toHaveBeenCalled();
  });

  it('registers the token right after the user allows notifications', async () => {
    const registerPush = await mount(port('granted'));
    await act(async () => {
      await turnOn();
    });
    expect(registerPush).toHaveBeenCalledWith({
      token: 'ExponentPushToken[abc]',
      platform: 'ios',
    });
    expect(screen.getByTestId('permission')).toHaveTextContent('granted');
  });

  it('registers nothing when the user declines', async () => {
    const registerPush = await mount(port('settings'));
    await act(async () => {
      await turnOn();
    });
    expect(registerPush).not.toHaveBeenCalled();
    expect(screen.getByTestId('permission')).toHaveTextContent('settings');
  });
});
