import { fireEvent, render, screen } from '@testing-library/react-native';

import type { SessionSummary } from '../manager';
import { ConnectedApps } from './ConnectedApps';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../components/useReducedMotion', () => ({
  useReducedMotion: () => false,
  useScreenReaderEnabled: () => false,
}));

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

function setup(list: SessionSummary[] = sessions, state: 'ready' | 'reconnecting' = 'ready') {
  const handlers = {
    onConnectApp: jest.fn(),
    onDisconnect: jest.fn(),
    onDisconnectAll: jest.fn(),
  };
  return {
    handlers,
    view: <ConnectedApps sessions={list} now={now} state={state} {...handlers} />,
  };
}

describe('ConnectedApps list', () => {
  it('shows domain, short account, networks and times for each session', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getByText('app.uniswap.org')).toBeOnTheScreen();
    expect(screen.getByText('0x5290…9EE7 · Sepolia, Base Sepolia')).toBeOnTheScreen();
    expect(screen.getByText('Connected 8 Dec')).toBeOnTheScreen();
    expect(screen.getByText('Last used 2 h ago')).toBeOnTheScreen();
    expect(screen.getByText('aave.com')).toBeOnTheScreen();
  });

  it('shows the empty state with a way to connect', async () => {
    const { view, handlers } = setup([]);
    await render(view);
    expect(screen.getByText('No connected apps')).toBeOnTheScreen();
    expect(
      screen.getByText('Connect to a dapp by scanning its WalletConnect code.'),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Connect an app' }));
    expect(handlers.onConnectApp).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Disconnect all')).toBeNull();
  });

  it('says it is reconnecting when the relay is down', async () => {
    const { view } = setup(sessions, 'reconnecting');
    await render(view);
    expect(screen.getByText('Reconnecting…')).toBeOnTheScreen();
  });

  it('draws the domain as plain text, never as a link', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getByText('app.uniswap.org')).not.toHaveProp('onPress');
  });
});

describe('ConnectedApps disconnect', () => {
  it('opens the detail and disconnects one session', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByText('app.uniswap.org'));
    expect(screen.getByText(account)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect' }));
    expect(handlers.onDisconnect).toHaveBeenCalledWith('a');
  });

  it('asks before disconnecting everything', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect all' }));
    expect(screen.getByText('Disconnect all apps?')).toBeOnTheScreen();
    expect(
      screen.getByText("They'll need to connect again to ask you for anything."),
    ).toBeOnTheScreen();
    expect(handlers.onDisconnectAll).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('confirm-disconnect-all'));
    expect(handlers.onDisconnectAll).toHaveBeenCalledTimes(1);
  });

  it('keeps everything when the user cancels the confirmation', async () => {
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect all' }));
    await fireEvent.press(screen.getByTestId('cancel-disconnect-all'));
    expect(handlers.onDisconnectAll).not.toHaveBeenCalled();
  });
});
