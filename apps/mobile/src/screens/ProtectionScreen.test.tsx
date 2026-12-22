import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { alertsCopy } from '../copy/alerts';
import { protectionCopy } from '../copy/protection';
import { createProtectionSource, setProtectionSource } from '../protection/source';
import type { ProtectionStatus } from '../protection/status';
import type { NotificationPermission, NotificationsPort } from '../push/port';
import { WalletProvider } from '../wallet/context';
import { ProtectionScreen } from './ProtectionScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const base: ProtectionStatus = { level: 'protected', reasons: [], notices: [], checkedAtMs: 1 };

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

async function show(
  status: ProtectionStatus,
  options: { onBack?: () => void; permission?: NotificationPermission } = {},
) {
  const { onBack = jest.fn(), permission = 'ask' } = options;
  setProtectionSource(createProtectionSource(status));
  const services = testServices();
  const fake = port(permission);
  services.alerts.notifications = fake.value;
  await render(
    <WalletProvider services={services}>
      <ProtectionScreen onBack={onBack} />
    </WalletProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return { onBack, calls: fake.calls };
}

const limited = (...reasons: ProtectionStatus['reasons'][number][]): ProtectionStatus => ({
  ...base,
  level: 'limited',
  reasons,
});

describe('ProtectionScreen', () => {
  afterEach(() => {
    setProtectionSource(createProtectionSource());
  });

  it('says all is well when protected', async () => {
    await show(base);
    expect(screen.getByText(protectionCopy.screen.safe)).toBeOnTheScreen();
    expect(screen.getByText(protectionCopy.screen.safeBody)).toBeOnTheScreen();
  });

  it('lists every reason when limited', async () => {
    await show(
      limited(
        { reason: 'alerts_off', chainId: null },
        { reason: 'chain_unreachable', chainId: 11155111 },
      ),
    );
    expect(screen.getByText(protectionCopy.screen.limitedBody)).toBeOnTheScreen();
    expect(screen.getByText('Notifications are off')).toBeOnTheScreen();
    expect(screen.getByText("Can't reach Sepolia")).toBeOnTheScreen();
  });

  it('says one notice for a reason that holds on several networks, naming them all', async () => {
    await show(
      limited(
        { reason: 'watcher_behind', chainId: 11155111 },
        { reason: 'watcher_behind', chainId: 84532 },
        { reason: 'watcher_behind', chainId: 421614 },
        { reason: 'watcher_behind', chainId: 11155420 },
      ),
    );
    expect(screen.getAllByText('Alerts may be late')).toHaveLength(1);
    expect(
      screen.getByText(
        'Monitoring for Sepolia, Base Sepolia, Arbitrum Sepolia and OP Sepolia are behind.',
      ),
    ).toBeOnTheScreen();
  });

  it('says a silent server once, in the words Settings and Networks use', async () => {
    await show(limited({ reason: 'backend_unreachable', chainId: null }));
    expect(screen.getAllByText(protectionCopy.serverState.unreachable)).toHaveLength(1);
  });

  it('says unreliable checks in the same words as Settings and Networks', async () => {
    await show(limited({ reason: 'simulation_unavailable', chainId: 84532 }));
    expect(screen.getByText(protectionCopy.serverState.unreliable)).toBeOnTheScreen();
    expect(screen.getByText("Can't check transactions on Base Sepolia")).toBeOnTheScreen();
  });

  it('asks the system for notifications from the Turn on action', async () => {
    const { calls } = await show(limited({ reason: 'alerts_off', chainId: null }));
    await fireEvent.press(screen.getByRole('button', { name: 'Turn on' }));
    const buttons = await screen.findAllByRole('button', { name: alertsCopy.permission.turnOn });
    // The banner's own button comes first; the sheet's is the last.
    for (const sheetButton of buttons.slice(-1)) await fireEvent.press(sheetButton);
    expect(calls).toEqual(['request']);
  });

  it('sends a blocked permission to the system settings', async () => {
    const { calls } = await show(limited({ reason: 'alerts_off', chainId: null }), {
      permission: 'settings',
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Turn on' }));
    await fireEvent.press(
      await screen.findByRole('button', { name: alertsCopy.permission.openSettings }),
    );
    expect(calls).toEqual(['settings']);
  });

  it('does not say notifications are off when only the registration is missing', async () => {
    await show(limited({ reason: 'push_unregistered', chainId: null }), { permission: 'granted' });
    expect(screen.queryByText('Notifications are off')).toBeNull();
    expect(screen.getByText("Alerts can't reach this phone")).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
  });

  it.each([
    ['checking', protectionCopy.screen.checkingBody],
    ['offline', protectionCopy.screen.offlineBody],
  ] as const)('explains the %s state with no reasons', async (level, body) => {
    await show({ ...base, level });
    expect(screen.getByText(body)).toBeOnTheScreen();
  });

  it('goes back', async () => {
    const { onBack } = await show(base);
    await fireEvent.press(screen.getByLabelText(/back/i));
    expect(onBack).toHaveBeenCalled();
  });
});
