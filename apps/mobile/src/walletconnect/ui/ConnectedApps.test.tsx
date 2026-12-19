import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { Wallet, WalletId } from '../../../modules/signer';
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
    walletId: null,
    verified: true,
    chains: [11155111, 84532],
    connectedAt: Date.UTC(2026, 11, 8, 9) / 1000,
    lastUsedAt: now - 2 * 3600,
  },
  {
    topic: 'b',
    domain: 'aave.com',
    account,
    walletId: null,
    verified: false,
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
    onRetryRead: jest.fn(),
  };
  const props: ConnectedAppsProps = {
    status: 'ready',
    sessions,
    now,
    state: 'ready',
    waiting: [],
    handedOver: [],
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
    expect(screen.getAllByText(/Sepolia, Base Sepolia \u00b7 2 hours ago$/)[0]).toBeOnTheScreen();
    expect(screen.queryByText(/Last used/)).toBeNull();
    expect(screen.getByText('aave.com')).toBeOnTheScreen();
  });

  it('does not add a line for the wallet an app is connected to', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.queryByText(/0x5290/)).toBeNull();
  });

  it('puts a green check beside a verified domain and none beside the others', async () => {
    const { view } = setup();
    await render(view);
    const checks = screen.getAllByTestId('verified-check', { includeHiddenElements: true });
    expect(checks).toHaveLength(1);
    expect(screen.getByLabelText(/^app\.uniswap\.org, Verified domain/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/^aave\.com\./)).toBeOnTheScreen();
  });

  it('joins what the app calls itself and the networks into one wrapping line', async () => {
    const [first, second] = sessions;
    if (first === undefined || second === undefined) throw new Error('fixture');
    const { view } = setup({ sessions: [{ ...first, claimedName: 'Uniswap' }, second] });
    await render(view);
    const line = screen.getByText(/^Calls itself \u201cUniswap\u201d, not verified \u00b7 /);
    expect(line.props['numberOfLines']).toBeUndefined();
  });

  it('gives each row 10 points above and below, as the kit does', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getByTestId('app-row-a')).toHaveStyle({ paddingVertical: 10 });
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

  it('has no Connect button under the list, only the scan shortcut and a quiet Disconnect all', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.queryByTestId('connect-app')).toBeNull();
    expect(screen.getByTestId('disconnect-all')).toBeOnTheScreen();
  });

  it('shows the name an app gives itself under its domain, marked as not verified', async () => {
    const [first, second] = sessions;
    if (first === undefined || second === undefined) throw new Error('fixture');
    const { view } = setup({ sessions: [{ ...first, claimedName: 'Uniswap Interface' }, second] });
    await render(view);
    expect(
      screen.getByText(/^Calls itself \u201cUniswap Interface\u201d, not verified \u00b7 /),
    ).toBeOnTheScreen();
    expect(screen.getAllByText('app.uniswap.org')).toHaveLength(1);
    expect(screen.queryByText(/Calls itself .*aave/)).toBeNull();
  });

  it('draws each app with its logo tile', async () => {
    const { view } = setup();
    await render(view);
    expect(screen.getAllByTestId('dapp-logo', { includeHiddenElements: true })).toHaveLength(2);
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

jest.setTimeout(30_000);

describe('a request waiting for the network', () => {
  const read: WaitingRead = {
    topic: 'a',
    id: 7,
    domain: 'app.uniswap.org',
    chainId: 8453,
    startedAtMs: 0,
  };

  it('opens the waiting sheet for the request, naming whose it is', async () => {
    const { view } = setup({ waiting: [read] });
    await render(view);
    expect(screen.getByText('Opening app.uniswap.org\u2019s request')).toBeOnTheScreen();
  });

  it('says Ready to review when the read ends before 2 seconds, then lets go', async () => {
    const rendered = await render(setup({ waiting: [read] }).view);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(800);
    });
    await rendered.rerender(setup({ waiting: [], handedOver: ['a:7'] }).view);
    expect(screen.getByText('Ready to review')).toBeOnTheScreen();
    expect(screen.queryByText('Cancel')).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1400);
    });
    expect(screen.queryByText('Ready to review')).toBeNull();
    expect(screen.queryByTestId('request-waiting-sheet')).toBeNull();
  });

  it('goes straight to the refusal when a read fails within 2 seconds', async () => {
    const rendered = await render(setup({ waiting: [read] }).view);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(800);
    });
    await rendered.rerender(setup({ waiting: [], handedOver: [] }).view);
    expect(screen.queryByText('Ready to review')).toBeNull();
    expect(screen.queryByTestId('request-waiting-sheet')).toBeNull();
  });

  it('just closes when a slow read ends after the words have appeared', async () => {
    const rendered = await render(setup({ waiting: [read] }).view);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2500);
    });
    expect(screen.getByText('Checking app.uniswap.org\u2019s request')).toBeOnTheScreen();
    await rendered.rerender(setup({ waiting: [] }).view);
    expect(screen.queryByText('Ready to review')).toBeNull();
  });

  it('does not claim Ready to review for a read the user cancelled', async () => {
    const rendered = await render(setup({ waiting: [read] }).view);
    await act(async () => {
      await fireEvent.press(screen.getByText('Cancel'));
    });
    await rendered.rerender(setup({ waiting: [] }).view);
    expect(screen.queryByText('Ready to review')).toBeNull();
  });

  it('cancels that request from the sheet, and retries only the read', async () => {
    const { view, handlers } = setup({ waiting: [read] });
    await render(view);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    await act(async () => {
      await fireEvent.press(screen.getByText('Try again'));
    });
    expect(handlers.onRetryRead).toHaveBeenCalledWith('a', 7);
    expect(handlers.onDecline).not.toHaveBeenCalled();
    await act(async () => {
      await fireEvent.press(screen.getByText('Cancel'));
    });
    expect(handlers.onDecline).toHaveBeenCalledWith('a', 7);
  });
});

describe('Connected apps disconnect', () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Platform.OS = originalOs;
  });

  it('disconnects one app at once on iPhone, with no dialog and no Undo', async () => {
    Platform.OS = 'ios';
    const { view, handlers } = setup();
    const rendered = await render(view);
    await fireEvent.press(screen.getByTestId('disconnect-a'));
    expect(handlers.onDisconnect).toHaveBeenCalledWith('a');
    expect(screen.queryByTestId('dialog-confirm')).toBeNull();
    // The toast waits for the list to confirm the app is gone.
    expect(screen.queryByTestId('toast-caption')).toBeNull();
    const rest = sessions.filter((session) => session.topic !== 'a');
    await rendered.rerender(setup({ sessions: rest }).view);
    expect(screen.getByTestId('toast-caption')).toHaveTextContent('Disconnected');
    expect(screen.queryByText('Undo')).toBeNull();
  });

  it('takes the app off the list on Android and offers Undo, which keeps it', async () => {
    Platform.OS = 'android';
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByTestId('disconnect-a'));
    expect(screen.queryByTestId('disconnect-a')).toBeNull();
    expect(screen.getByText('Disconnected app.uniswap.org')).toBeOnTheScreen();
    expect(handlers.onDisconnect).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Undo'));
    expect(screen.getByTestId('disconnect-a')).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(handlers.onDisconnect).not.toHaveBeenCalled();
  });

  it('disconnects for real once the Android snackbar has gone', async () => {
    Platform.OS = 'android';
    const { view, handlers } = setup();
    await render(view);
    await fireEvent.press(screen.getByTestId('disconnect-b'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(handlers.onDisconnect).toHaveBeenCalledTimes(1);
    expect(handlers.onDisconnect).toHaveBeenCalledWith('b');
  });

  it('still disconnects when the screen closes before the snackbar ends', async () => {
    Platform.OS = 'android';
    const { view, handlers } = setup();
    const rendered = await render(view);
    await fireEvent.press(screen.getByTestId('disconnect-a'));
    await rendered.unmount();
    expect(handlers.onDisconnect).toHaveBeenCalledWith('a');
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
    expect(handlers.onDisconnectAll).toHaveBeenCalledWith(['a', 'b']);
  });
});

const main = {
  id: 1 as WalletId,
  kind: 'derived',
  name: 'Main',
  address: '0x8F3a91C2d1000000000000000000000000000001',
  canSign: true,
  ownsVault: false,
  accountIndex: 0,
} satisfies Wallet;
const imported = {
  id: 2 as WalletId,
  kind: 'imported',
  name: 'Imported 1',
  address: '0x4C7d2E91b0000000000000000000000000000002',
  canSign: true,
  ownsVault: false,
  accountIndex: null,
} satisfies Wallet;
const wallets: readonly Wallet[] = [main, imported];

const forWallet = (walletId: WalletId, topic: string, domain: string): SessionSummary => ({
  topic,
  domain,
  account,
  walletId,
  verified: false,
  chains: [11155111],
  connectedAt: now - 86_400,
  lastUsedAt: now - 86_400,
});
const owned: SessionSummary[] = [
  forWallet(main.id, 'm1', 'app.uniswap.org'),
  forWallet(main.id, 'm2', 'aave.com'),
  forWallet(main.id, 'm3', 'curve.fi'),
  forWallet(imported.id, 'i1', 'opensea.io'),
];

describe('ConnectedApps wallet filter', () => {
  it('shows the first wallet under the title and lists only its apps', async () => {
    const { view } = setup({ sessions: owned, wallets });
    await render(view);
    expect(screen.getByRole('button', { name: 'Apps for Main. Change wallet' })).toBeOnTheScreen();
    expect(screen.getByText('app.uniswap.org')).toBeOnTheScreen();
    expect(screen.queryByText('opensea.io')).toBeNull();
  });

  it('lists every wallet with its app count and the one-wallet rule', async () => {
    const { view } = setup({ sessions: owned, wallets });
    await render(view);
    await fireEvent.press(screen.getByTestId('apps-wallet-chip'));
    expect(screen.getByText('Show apps for')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'Main, 3 apps' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Imported 1, 1 app' })).not.toBeChecked();
    expect(
      screen.getByText("Each app connects to one wallet and only sees that wallet's address."),
    ).toBeOnTheScreen();
  });

  it('filters the list to the wallet that is picked and names its kind on the chip', async () => {
    const { view } = setup({ sessions: owned, wallets });
    await render(view);
    await fireEvent.press(screen.getByTestId('apps-wallet-chip'));
    await fireEvent.press(screen.getByTestId('apps-wallet-2'));
    expect(screen.getByText('opensea.io')).toBeOnTheScreen();
    expect(screen.queryByText('app.uniswap.org')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Apps for Imported 1. Change wallet' }),
    ).toBeOnTheScreen();
    expect(screen.getByText('\u00b7 Imported', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('names the wallet in the Disconnect all dialog and disconnects only its apps', async () => {
    const { view, handlers } = setup({ sessions: owned, wallets });
    await render(view);
    await fireEvent.press(screen.getByTestId('apps-wallet-chip'));
    await fireEvent.press(screen.getByTestId('apps-wallet-2'));
    await fireEvent.press(screen.getByTestId('disconnect-all'));
    expect(screen.getByText('Disconnect all apps from Imported 1?')).toBeOnTheScreen();
    expect(
      screen.getByText(
        "They won't see Imported 1's address or send requests until you connect again.",
      ),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(handlers.onDisconnectAll).toHaveBeenCalledWith(['i1']);
  });

  it('never disconnects another wallet when the first one is confirmed', async () => {
    const { view, handlers } = setup({ sessions: owned, wallets });
    await render(view);
    await fireEvent.press(screen.getByTestId('disconnect-all'));
    expect(screen.getByText('Disconnect all apps from Main?')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('dialog-confirm'));
    expect(handlers.onDisconnectAll).toHaveBeenCalledWith(['m1', 'm2', 'm3']);
  });

  describe('an app whose wallet is unknown', () => {
    const unknown = { ...forWallet(main.id, 'u1', 'old.example'), walletId: null };

    it.each([
      ['Main', null],
      ['Imported 1', 'apps-wallet-2'],
    ])('is listed under %s with a muted note, so it can be disconnected', async (_name, pick) => {
      const { view } = setup({ sessions: [...owned, unknown], wallets });
      await render(view);
      if (pick !== null) {
        await fireEvent.press(screen.getByTestId('apps-wallet-chip'));
        await fireEvent.press(screen.getByTestId(pick));
      }
      expect(screen.getByText('old.example')).toBeOnTheScreen();
      expect(screen.getByText('Wallet unknown')).toBeOnTheScreen();
      expect(screen.getByTestId('disconnect-u1')).toBeOnTheScreen();
    });

    it('is ended by Disconnect all for any wallet', async () => {
      const { view, handlers } = setup({ sessions: [...owned, unknown], wallets });
      await render(view);
      await fireEvent.press(screen.getByTestId('apps-wallet-chip'));
      await fireEvent.press(screen.getByTestId('apps-wallet-2'));
      await fireEvent.press(screen.getByTestId('disconnect-all'));
      await fireEvent.press(screen.getByTestId('dialog-confirm'));
      expect(handlers.onDisconnectAll).toHaveBeenCalledWith(['i1', 'u1']);
    });

    describe('with a wallet this list does not hold', () => {
      // A watch-only wallet, or one removed since, is not in the list the screen is given.
      const stray = forWallet(99 as WalletId, 's1', 'stray.example');

      it.each([
        ['Main', null],
        ['Imported 1', 'apps-wallet-2'],
      ])('is listed under %s as a wallet unknown', async (_name, pick) => {
        const { view } = setup({ sessions: [...owned, stray], wallets });
        await render(view);
        if (pick !== null) {
          await fireEvent.press(screen.getByTestId('apps-wallet-chip'));
          await fireEvent.press(screen.getByTestId(pick));
        }
        expect(screen.getByText('stray.example')).toBeOnTheScreen();
        expect(screen.getByText('Wallet unknown')).toBeOnTheScreen();
      });

      it('is ended by Disconnect all', async () => {
        const { view, handlers } = setup({ sessions: [...owned, stray], wallets });
        await render(view);
        await fireEvent.press(screen.getByTestId('disconnect-all'));
        await fireEvent.press(screen.getByTestId('dialog-confirm'));
        expect(handlers.onDisconnectAll).toHaveBeenCalledWith(['m1', 'm2', 'm3', 's1']);
      });
    });

    it('counts in every wallet on the sheet', async () => {
      const { view } = setup({ sessions: [...owned, unknown], wallets });
      await render(view);
      await fireEvent.press(screen.getByTestId('apps-wallet-chip'));
      expect(screen.getByRole('radio', { name: 'Main, 4 apps' })).toBeOnTheScreen();
      expect(screen.getByRole('radio', { name: 'Imported 1, 2 apps' })).toBeOnTheScreen();
    });

    it('is not marked unknown when no wallet list is known', async () => {
      const { view } = setup({ sessions: [unknown] });
      await render(view);
      expect(screen.queryByText('Wallet unknown')).toBeNull();
    });
  });

  it('shows the empty state for a wallet with no apps', async () => {
    const { view } = setup({ sessions: owned.slice(3), wallets });
    await render(view);
    expect(screen.getByText('No apps connected')).toBeOnTheScreen();
    expect(screen.queryByTestId('disconnect-all')).toBeNull();
  });

  it('is a plain label, not a button, when there is only one wallet', async () => {
    const { view } = setup({ sessions: owned, wallets: [main] });
    await render(view);
    expect(screen.getByTestId('apps-wallet-chip')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Change wallet/ })).toBeNull();
  });

  it('shows no chip and lists every app while no wallet list is known', async () => {
    const { view } = setup({ sessions: owned });
    await render(view);
    expect(screen.queryByTestId('apps-wallet-chip')).toBeNull();
    expect(screen.getByText('opensea.io')).toBeOnTheScreen();
  });
});
