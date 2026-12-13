import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { useAlerts, useAlertsRefresh, useWatchStatus } from './useAlerts';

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

  it('tries the push token again while it is mounted when the first try fails', async () => {
    const services = testServices();
    const registerPush = jest
      .spyOn(services.backend, 'registerPush')
      .mockResolvedValueOnce({ ok: false, reason: 'rejected' })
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
    expect(registerPush).toHaveBeenCalledTimes(1);
    services.clock.now += 120_000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    expect(registerPush).toHaveBeenCalledTimes(2);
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

const vault = {
  chainId: 84532,
  safe: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  delay: '0x1111111111111111111111111111111111111111',
} as const;

function Status() {
  const status = useWatchStatus();
  return <Text testID="status">{status === null ? 'none' : JSON.stringify(status)}</Text>;
}

describe('vault watches', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('are registered on start and kept in the the persona store', async () => {
    const services = testServices();
    services.alerts.vaultsOf = () => [vault];
    const watch = jest.spyOn(services.backend, 'watchVault').mockResolvedValue({ ok: true });
    await render(mount(services));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(watch).toHaveBeenCalledWith(vault);
    const [entry] = services.persona.get().alerts.watches;
    expect(entry?.registeredAtMs).toBe(services.nowMs());
    expect(entry?.failed).toBeUndefined();
  });

  it('are marked when the server did not accept them, and the status says so', async () => {
    const services = testServices();
    services.alerts.vaultsOf = () => [vault];
    jest
      .spyOn(services.backend, 'watchVault')
      .mockResolvedValue({ ok: false, reason: 'unavailable' });
    await render(
      mount(
        services,
        <>
          <Refresher />
          <Status />
        </>,
      ),
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(services.persona.get().alerts.watches[0]?.failed).toBe(true);
    expect(screen.getByTestId('status')).toHaveTextContent('{"kind":"inactive"}');
  });

  it('are reported active with their age once registered', async () => {
    const services = testServices();
    services.alerts.vaultsOf = () => [vault];
    jest.spyOn(services.backend, 'watchVault').mockResolvedValue({ ok: true });
    await render(
      mount(
        services,
        <>
          <Refresher />
          <Status />
        </>,
      ),
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('status')).toHaveTextContent('{"kind":"active","ageDays":0}');
  });

  it('are not reported for an install without a vault', async () => {
    const services = testServices();
    await render(mount(services, <Status />));
    expect(screen.getByTestId('status')).toHaveTextContent('none');
  });
});

describe('useAlerts', () => {
  it('reports the open alerts of the persona', async () => {
    const services = testServices();
    await render(mount(services, <Reader />));
    expect(screen.getByTestId('open')).toHaveTextContent('0');
  });
});

describe('watch status', () => {
  it('reads the paired vaults again only when the persona changes, not on every render', async () => {
    const services = testServices();
    const vaultsOf = jest.fn(() => [vault]);
    services.alerts.vaultsOf = vaultsOf;
    const view = await render(mount(services, <Status />));
    const calls = vaultsOf.mock.calls.length;
    await view.rerender(mount(services, <Status />));
    await view.rerender(mount(services, <Status />));
    expect(vaultsOf).toHaveBeenCalledTimes(calls);
    await act(() => {
      services.persona.set({ ...services.persona.get() });
    });
    expect(vaultsOf.mock.calls.length).toBeGreaterThan(calls);
  });
});
