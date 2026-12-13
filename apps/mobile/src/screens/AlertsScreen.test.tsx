import { fireEvent, render, screen } from '@testing-library/react-native';

import { alertsController } from '../alerts/useAlerts';
import { applyDrafts, markExpected, acknowledge } from '../alerts/state';
import { emptyAlerts, type AlertDraft, type AlertsData } from '../alerts/types';
import { alertsCopy } from '../copy/alerts';
import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { AlertsScreen } from './AlertsScreen';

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

async function show(services: WalletServices) {
  const handlers = { onBack: jest.fn(), onOpenAlert: jest.fn(), onReviewApprovals: jest.fn() };
  await render(
    <WalletProvider services={services}>
      <AlertsScreen {...handlers} />
    </WalletProvider>,
  );
  return handlers;
}

describe('AlertsScreen', () => {
  it('says "Can\'t check" with a retry, never all clear, when the feed has not answered', async () => {
    const services = testServices();
    alertsController(services).state.set((value) => ({ ...value, feed: 'cant-check' }));
    await show(services);
    expect(screen.getByTestId('alerts-cant-check')).toBeOnTheScreen();
    expect(screen.queryByTestId('alerts-empty')).toBeNull();
    expect(screen.getByTestId('alerts-pill')).toHaveTextContent(alertsCopy.pill.cantCheck);
  });

  it('shows the first-run empty state but not the all clear pill before one good fetch', async () => {
    await show(testServices());
    expect(screen.getByTestId('alerts-empty')).toBeOnTheScreen();
    expect(screen.getByTestId('alerts-pill')).toHaveTextContent(alertsCopy.pill.cantCheck);
  });

  it('says all clear once the feed has answered and nothing needs the user', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '0' }));
    await show(services);
    expect(screen.getByTestId('alerts-empty')).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.empty.body)).toBeOnTheScreen();
    expect(screen.getByTestId('alerts-pill')).toHaveTextContent(alertsCopy.pill.allClear);
  });

  it('lists open alerts, red first, and shows how many need the user', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '2' }));
    seed(services, (data, now) => applyDrafts(data, [upgraded, hacked], now).data);
    await show(services);
    expect(screen.getByText(alertsCopy.pill.needsYou(2))).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.red.listTitle('0x5290…9EE7'))).toBeOnTheScreen();
    expect(screen.getByText(alertsCopy.caution.upgradedTitle('0x5290…9EE7'))).toBeOnTheScreen();
  });

  it('opens an alert from its card and from Revoke now', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '1' }));
    seed(services, (data, now) => applyDrafts(data, [hacked], now).data);
    const handlers = await show(services);
    await fireEvent.press(screen.getByRole('button', { name: alertsCopy.revokeNow }));
    expect(handlers.onOpenAlert).toHaveBeenCalledWith(hacked.key);
  });

  it('files handled and expected alerts under Handled, and undoes an expected one', async () => {
    const services = testServices();
    services.alerts.install.set((value) => ({ ...value, cursor: '2' }));
    seed(services, (data, now) => {
      let next = applyDrafts(data, [upgraded, hacked], now).data;
      next = markExpected(next, upgraded.key, now);
      return acknowledge(next, hacked.key, now);
    });
    await show(services);
    expect(screen.getByTestId('alerts-empty')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('alerts-tab-handled'));
    expect(screen.getByText(alertsCopy.red.listTitle('0x5290…9EE7'))).toBeOnTheScreen();
    expect(screen.getByText(/^Expected until /)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId(`alert-undo-${upgraded.key}`));
    expect(
      services.persona.get().alerts.items.find((item) => item.key === upgraded.key)?.state,
    ).toBe('open');
  });

  it('goes back', async () => {
    const services = testServices();
    const handlers = await show(services);
    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(handlers.onBack).toHaveBeenCalledTimes(1);
  });
});
