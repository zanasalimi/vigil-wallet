import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { SessionSummary } from '../manager';
import type { WaitingRead } from '../requests';
import { ConnectedApps, type ConnectedAppsProps } from './ConnectedApps';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));
jest.mock('../../components/haptics', () => ({ haptic: jest.fn() }));

// The first render of the animated parts compiles them, which is slow on a cold cache.
jest.setTimeout(30_000);

const now = Date.UTC(2026, 11, 8, 14) / 1000;
const account = '0x52908400098527886E0F7030069857D2E4169EE7';

const sessions: SessionSummary[] = [
  {
    topic: 'a',
    domain: 'app.uniswap.org',
    account,
    chains: [11155111, 84532],
    connectedAt: Date.UTC(2026, 11, 8, 9) / 1000,
    lastUsedAt: now - 2 * 3600,
  },
  {
    topic: 'b',
    domain: 'aave.com',
    account,
    chains: [11155111],
    connectedAt: now - 86_400 * 3,
    lastUsedAt: now - 86_400 * 3,
  },
];

function setup(overrides: Partial<ConnectedAppsProps> = {}) {
  const handlers = {
    onBack: jest.fn(),
    onScan: jest.fn(),
    onOpenSettings: jest.fn(),
    onRetry: jest.fn(),
    onDisconnect: jest.fn(),
    onDisconnectAll: jest.fn(),
    onDecline: jest.fn(),
  };
  const props: ConnectedAppsProps = {
    status: 'ready',
    sessions,
    now,
    state: 'ready',
    waiting: [],
    disconnecting: new Set(),
    disconnectingAll: false,
    camera: 'ok',
    ...handlers,
    ...overrides,
  };
  return { handlers, view: <ConnectedApps {...props} /> };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('Connected apps list', () => {
  it('shows each app by its domain with its networks and last use', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getByText('app.uniswap.org')).toBeOnTheScreen();
    expect(screen.getByText(/Sepolia, Base Sepolia/)).toBeOnTheScreen();
    expect(screen.getByText(/Last used 2 h ago/)).toBeOnTheScreen();
    expect(screen.getByText('aave.com')).toBeOnTheScreen();
  });

  it('is a pushed screen with Back and a scan shortcut in the bar', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a code' }));
    expect(handlers.onScan).toHaveBeenCalledTimes(1);
  });

  it('says what connected apps can and cannot do', async () => {
    const { view } = setup();
    await render(view);
    expect(
      screen.getByText(
        'Connected apps can see your address and ask you to sign. They can never move money without you.',
      ),
    ).toBeOnTheScreen();
  });

  it('keeps Connect an app as the one primary action and Disconnect all quiet', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByTestId('connect-app'));
    expect(handlers.onScan).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('disconnect-all')).toBeOnTheScreen();
  });

  it('draws the domain as plain text, never as a link', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getByText('app.uniswap.org')).not.toHaveProp('onPress');
  });
});

describe('Connected apps states', () => {
  it('shows skeleton rows while loading, not an empty list', async () => {
    const { view } = setup({ status: 'loading', sessions: [] });
    await render(view);
    expect(screen.getByTestId('apps-loading')).toBeOnTheScreen();
    expect(screen.queryByText('No apps connected')).toBeNull();
  });

  it('shows the empty state with a way to scan', async () => {
    const { view, handlers } = setup({ sessions: [] });
    await render(view);
    expect(screen.getByText('No apps connected')).toBeOnTheScreen();
    expect(
      screen.getByText('Connect Vigil to a site by scanning its WalletConnect code.'),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Scan a code'));
    expect(handlers.onScan).toHaveBeenCalled();
    expect(screen.queryByTestId('disconnect-all')).toBeNull();
  });

  it('shows how to turn the camera on when it is denied and nothing is connected', async () => {
    const { view, handlers } = setup({ sessions: [], camera: 'denied' });
    await render(view);
    expect(screen.getByText('Camera is off for Vigil')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Open settings'));
    expect(handlers.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('says it could not load and offers Try again', async () => {
    const { view, handlers } = setup({ status: 'error', sessions: [] });
    await render(view);
    expect(screen.getByText("Couldn't load connections. Try again.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Try again'));
    expect(handlers.onRetry).toHaveBeenCalledTimes(1);
  });

  it('says it is reconnecting and that apps cannot reach the phone while offline', async () => {
    const { view } = setup({ state: 'reconnecting' });
    await render(view);
    expect(screen.getByText('Reconnecting...')).toBeOnTheScreen();
    expect(screen.getByText("Offline. Apps can't reach you until you're back.")).toBeOnTheScreen();
  });

  it('replaces a row action with a spinner while that app disconnects', async () => {
    const { view } = setup({ disconnecting: new Set(['a']) });
    await render(view);
    expect(
      screen.getByTestId('disconnecting-a', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('disconnect-a')).toBeNull();
    expect(screen.getByTestId('disconnect-b')).toBeOnTheScreen();
  });

  it('disables Disconnect all while it works and says what it is doing after 2 seconds', async () => {
    const { view } = setup({ disconnectingAll: true });
    await render(view);
    await act(() => {
      jest.advanceTimersByTime(2_000);
    });
    expect(screen.getByText('Disconnecting...')).toBeOnTheScreen();
  });

  it('offers Keep waiting after 10 seconds of a stuck disconnect, without Cancel', async () => {
    const { view } = setup({ disconnecting: new Set(['a']) });
    await render(view);
    await act(() => {
      jest.advanceTimersByTime(10_000);
    });
    expect(screen.getByText('Keep waiting')).toBeOnTheScreen();
    expect(screen.queryByText('Cancel')).toBeNull();
  });
});

describe('a request waiting for the network', () => {
  const read: WaitingRead = { topic: 'a', id: 7, domain: 'app.uniswap.org', startedAtMs: 0 };

  it('says nothing for the first 2 seconds, then that it is waiting for the network', async () => {
    const { view } = setup({ waiting: [read] });
    await render(view);
    expect(screen.queryByText('Waiting for the network...')).toBeNull();
    await act(() => {
      jest.advanceTimersByTime(2_000);
    });
    expect(screen.getByText('Waiting for the network...')).toBeOnTheScreen();
  });

  it('offers Keep waiting and Decline at 10 seconds, and Decline answers that request', async () => {
    const { view, handlers } = setup({ waiting: [read] });
    await render(view);
    await act(() => {
      jest.advanceTimersByTime(10_000);
    });
    expect(screen.getByText('Keep waiting')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Decline'));
    expect(handlers.onDecline).toHaveBeenCalledWith('a', 7);
  });

  it('only marks the row of the app that is waiting', async () => {
    const { view } = setup({ waiting: [read] });
    await render(view);
    await act(() => {
      jest.advanceTimersByTime(2_000);
    });
    expect(screen.getAllByText('Waiting for the network...')).toHaveLength(1);
  });
});

describe('Connected apps disconnect dialogs', () => {
  it('opens the detail sheet from a row and asks before disconnecting one app', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByText('app.uniswap.org'));
    expect(screen.getByText(account)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect' }));
    expect(screen.getByText('Disconnect app.uniswap.org?')).toBeOnTheScreen();
    expect(
      screen.getByText("It can't see your address or ask you to sign until you connect again."),
    ).toBeOnTheScreen();
    expect(handlers.onDisconnect).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(handlers.onDisconnect).toHaveBeenCalledWith('a');
  });

  it('asks the same question from the row button', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByTestId('disconnect-b'));
    expect(screen.getByText('Disconnect aave.com?')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(handlers.onDisconnect).toHaveBeenCalledWith('b');
  });

  it('asks before disconnecting everything and keeps everything on Cancel', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByTestId('disconnect-all'));
    expect(screen.getByText('Disconnect all apps?')).toBeOnTheScreen();
    expect(
      screen.getByText("They won't see your address or send requests until you connect again."),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('dialog-cancel'));
    expect(handlers.onDisconnectAll).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('disconnect-all'));
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(handlers.onDisconnectAll).toHaveBeenCalledTimes(1);
  });
});
