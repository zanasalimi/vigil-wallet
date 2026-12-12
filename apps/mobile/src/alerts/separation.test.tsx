import { act, render } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { emptyPersona } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { applyDrafts } from './state';
import { emptyAlerts } from './types';
import { alertsController, useAlertsRefresh } from './useAlerts';

function Refresher() {
  useAlertsRefresh();
  return null;
}

const token = 'ExponentPushToken[shared]';

function persona(withData: boolean): WalletServices {
  const services = testServices();
  services.alerts.notifications = {
    platform: 'android',
    permission: () => Promise.resolve('granted'),
    request: () => Promise.resolve('granted'),
    token: () => Promise.resolve(token),
    openSettings: () => undefined,
    showAlertNotification: () => Promise.resolve(),
  };
  if (withData) {
    services.persona.set(() => ({
      ...emptyPersona,
      contacts: [{ name: 'Alice', address: '0x52908400098527886E0F7030069857D2E4169EE7' }],
      pushHistory: [{ atMs: 1, matched: true }],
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
  }
  return services;
}

// Each persona opens its own store, so one cannot read the other's alerts, contacts or wake
// history, and both talk to the server in exactly the same way.
describe('persona separation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  async function session(services: WalletServices) {
    const flags = jest.spyOn(services.backend, 'flags');
    const registerPush = jest
      .spyOn(services.backend, 'registerPush')
      .mockResolvedValue({ ok: true });
    const view = await render(
      <WalletProvider services={services}>
        <Refresher />
      </WalletProvider>,
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    const calls = { flags: flags.mock.calls, registerPush: registerPush.mock.calls };
    await view.unmount();
    return calls;
  }

  it('sends the same requests whichever persona is open', async () => {
    const real = await session(persona(true));
    const other = await session(persona(false));
    expect(other).toEqual(real);
    expect(real.flags).toHaveLength(1);
    expect(real.registerPush).toEqual([[{ token, platform: 'android' }]]);
  });

  it('keeps alerts, contacts and wake history inside the persona that made them', () => {
    const real = persona(true);
    const other = persona(false);
    alertsController(real).match();
    alertsController(other).match();
    expect(alertsController(real).state.get().openCount).toBe(1);
    expect(alertsController(other).state.get().openCount).toBe(0);
    expect(other.persona.get().contacts).toEqual([]);
    expect(other.persona.get().pushHistory).toEqual([]);
    expect(other.persona.get().alerts.items).toEqual([]);
  });
});
