import type { ReactElement } from 'react';
import { render } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { phishingRefreshMs, probeIntervalMs, useBackendRefresh } from './useBackendRefresh';

function Probe() {
  useBackendRefresh();
  return null;
}

function mount(services: ReturnType<typeof testServices>): ReactElement {
  return (
    <WalletProvider services={services}>
      <Probe />
    </WalletProvider>
  );
}

describe('useBackendRefresh', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function spied() {
    const services = testServices();
    const refresh = jest.spyOn(services.backend.phishing, 'refresh').mockResolvedValue();
    const probe = jest.spyOn(services.backend, 'probe').mockResolvedValue();
    return { services, refresh, probe };
  }

  it('syncs the phishing lists on start and then every six hours', async () => {
    const { services, refresh } = spied();
    await render(mount(services));
    expect(refresh).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(phishingRefreshMs);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('polls the backend every 60 seconds', async () => {
    const { services, probe } = spied();
    await render(mount(services));
    expect(probeIntervalMs).toBe(60_000);
    await jest.advanceTimersByTimeAsync(probeIntervalMs * 3);
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it('does not poll while the device is offline', async () => {
    const { services, probe } = spied();
    services.connectivity.set({ offline: true });
    await render(mount(services));
    await jest.advanceTimersByTimeAsync(probeIntervalMs * 2);
    expect(probe).not.toHaveBeenCalled();
  });

  it('stops its timers on unmount', async () => {
    const { services, probe } = spied();
    const view = await render(mount(services));
    await view.unmount();
    await jest.advanceTimersByTimeAsync(probeIntervalMs * 2);
    expect(probe).not.toHaveBeenCalled();
  });
});
