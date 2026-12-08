import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { useAlerts, useAlertsRefresh } from './useAlerts';

function Refresher() {
  useAlertsRefresh();
  return null;
}

function Reader() {
  const { state } = useAlerts();
  return <Text testID="open">{String(state.openCount)}</Text>;
}

function mount(services: WalletServices, children = <Refresher />) {
  return <WalletProvider services={services}>{children}</WalletProvider>;
}

describe('useAlertsRefresh', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('checks the feed on start and keeps checking while it is mounted', async () => {
    const services = testServices();
    const flags = jest.spyOn(services.backend, 'flags');
    const view = await render(mount(services));
    await jest.advanceTimersByTimeAsync(0);
    expect(flags).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(40_000);
    expect(flags.mock.calls.length).toBeGreaterThanOrEqual(2);
    await view.unmount();
    const calls = flags.mock.calls.length;
    await jest.advanceTimersByTimeAsync(120_000);
    expect(flags).toHaveBeenCalledTimes(calls);
  });

  it('registers the push token once permission is granted', async () => {
    const services = testServices();
    const registerPush = jest
      .spyOn(services.backend, 'registerPush')
      .mockResolvedValue({ ok: true });
    services.alerts.notifications = {
      platform: 'android',
      permission: () => Promise.resolve('granted'),
      request: () => Promise.resolve('granted'),
      token: () => Promise.resolve('ExponentPushToken[abc]'),
      openSettings: () => undefined,
      showAlertNotification: () => Promise.resolve(),
    };
    await render(mount(services));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(registerPush).toHaveBeenCalledWith({
      token: 'ExponentPushToken[abc]',
      platform: 'android',
    });
  });

  it('checks the feed again when a push wakes the app, and stops listening on unmount', async () => {
    const services = testServices();
    let wake: (() => void) | null = null;
    const unsubscribe = jest.fn();
    services.alerts.wakes = {
      onWake: (listener) => {
        wake = listener;
        return unsubscribe;
      },
      onTap: () => () => undefined,
      launchedByTap: () => Promise.resolve(false),
    };
    const flags = jest.spyOn(services.backend, 'flags');
    const view = await render(mount(services));
    await jest.advanceTimersByTimeAsync(0);
    const before = flags.mock.calls.length;
    await act(async () => {
      wake?.();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(flags.mock.calls.length).toBe(before + 1);
    expect(services.persona.get().pushHistory).toHaveLength(1);
    await view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('does not ask for a token when the build has no notification service', async () => {
    const services = testServices();
    const registerPush = jest.spyOn(services.backend, 'registerPush');
    await render(mount(services));
    await jest.advanceTimersByTimeAsync(0);
    expect(registerPush).not.toHaveBeenCalled();
  });
});

describe('useAlerts', () => {
  it('reports the open alerts of the persona', async () => {
    const services = testServices();
    await render(mount(services, <Reader />));
    expect(screen.getByTestId('open')).toHaveTextContent('0');
  });
});
