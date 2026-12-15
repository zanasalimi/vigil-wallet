import { act, fireEvent, render, screen } from '@testing-library/react-native';

import ConnectedAppsRoute from '../../app/connected-apps';
import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { createWalletConnectGateway } from './gateway';
import type { SessionControl } from './gateway';
import type { SessionSummary } from './manager';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), canGoBack: () => true }),
  usePathname: () => '/connected-apps',
}));
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const session: SessionSummary = {
  topic: 'a',
  domain: 'app.example.org',
  account: '0x0000000000000000000000000000000000000001',
  chains: [11155111],
  connectedAt: 1_800_000_000 - 3600,
  lastUsedAt: 1_800_000_000 - 3600,
};

async function mount() {
  const gateway = createWalletConnectGateway();
  let list: SessionSummary[] = [session];
  const listeners = new Set<() => void>();
  const disconnect = jest.fn((topic: string) => {
    list = list.filter((candidate) => candidate.topic !== topic);
    listeners.forEach((listener) => {
      listener();
    });
    return Promise.resolve();
  });
  const control: SessionControl = {
    sessions: () => list,
    disconnect,
    disconnectAll: jest.fn(() => Promise.resolve()),
    onSessionsChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const services = { ...testServices(), walletConnect: gateway };
  await render(
    <WalletProvider services={services}>
      <ConnectedAppsRoute />
    </WalletProvider>,
  );
  return { gateway, control, disconnect, services };
}

describe('connected apps route', () => {
  it('shows skeleton rows, not an empty list, until WalletConnect is running', async () => {
    await mount();
    expect(await screen.findByTestId('apps-loading')).toBeOnTheScreen();
    expect(screen.queryByText('No apps connected')).toBeNull();
  });

  it('lists the sessions and disconnects one through the gateway', async () => {
    const { gateway, control, disconnect } = await mount();
    await act(async () => {
      gateway.attach({ pairAndWait: () => Promise.resolve({ ok: true }), control });
      await Promise.resolve();
    });
    await fireEvent.press(await screen.findByText('app.example.org'));
    await fireEvent.press(screen.getByText('Disconnect'));
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(disconnect).toHaveBeenCalledWith('a');
    expect(await screen.findByText('No apps connected')).toBeOnTheScreen();
  });

  it('says so when a disconnect fails and keeps the session listed', async () => {
    const { gateway, control, disconnect } = await mount();
    disconnect.mockRejectedValueOnce(new Error('relay down'));
    await act(async () => {
      gateway.attach({ pairAndWait: () => Promise.resolve({ ok: true }), control });
      await Promise.resolve();
    });
    await fireEvent.press(await screen.findByText('app.example.org'));
    await fireEvent.press(screen.getByText('Disconnect'));
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(
      await screen.findByText(
        "Couldn't disconnect app.example.org. Check your connection and try again.",
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText('No apps connected')).toBeNull();
  });

  it('says it is reconnecting while the device is offline, and stops once it is back', async () => {
    const { services } = await mount();
    expect(screen.queryByText('Reconnecting...')).toBeNull();
    await act(async () => {
      services.connectivity.set({ offline: true });
      await Promise.resolve();
    });
    expect(screen.getByText('Reconnecting...')).toBeOnTheScreen();
    await act(async () => {
      services.connectivity.set({ offline: false });
      await Promise.resolve();
    });
    expect(screen.queryByText('Reconnecting...')).toBeNull();
  });

  it('opens the scanner to connect an app', async () => {
    const { gateway, control } = await mount();
    await act(async () => {
      gateway.attach({ pairAndWait: () => Promise.resolve({ ok: true }), control });
      await Promise.resolve();
    });
    await fireEvent.press(await screen.findByTestId('connect-app'));
    expect(mockPush).toHaveBeenCalledWith('/scan');
  });
});
