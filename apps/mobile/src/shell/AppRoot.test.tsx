import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, Text } from 'react-native';

import type { BaseServices } from '../app/createServices';
import { testServices } from '../../test/fakes/services';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { createLinkInbox, type LinkInbox } from '../walletconnect/links';
import { encodeDocument } from '../store/document';
import { emptyPersona } from '../store/persona';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import { defaultSettings } from '../wallet/settings';
import { AppRoot } from './AppRoot';
import { createShell } from './controller';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
// Only the session binding is under test; the native core is not loaded in jest.
jest.mock('../api/nativeProtection', () => ({ nativeProtection: jest.fn() }));
jest.mock('../approvals/coreRevoke', () => ({ coreRevokeBuilder: jest.fn() }));
jest.mock('../vaults/core', () => ({ coreVault: jest.fn() }));
jest.mock('../alerts/coreMatch', () => ({ coreMatcher: jest.fn() }));
jest.mock('../../modules/signer/secretField', () => ({
  VigilSecretField: jest.requireActual<typeof import('../../test/fakes/secretField')>(
    '../../test/fakes/secretField',
  ).FakeSecretField,
}));

const document = encodeDocument({
  persona: { ...emptyPersona, historyNoteSeen: true },
  settings: defaultSettings,
});

let announce: jest.SpyInstance;
let changeAppState: ((next: string) => void) | undefined;

beforeEach(() => {
  changeAppState = undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    changeAppState = handler as (next: string) => void;
    return { remove: jest.fn() };
  });
  announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

function Wallet() {
  const { persona } = useWallet();
  const seen = useStore(persona, (data) => data.historyNoteSeen);
  return <Text testID="wallet">{seen ? 'seen' : 'unseen'}</Text>;
}

async function mount(vault: FakeVault, inbox?: LinkInbox, services = testServices()) {
  const stop = jest.fn(() => Promise.resolve());
  const walletConnect = {
    start: jest.fn(() => Promise.resolve()),
    flush: jest.fn(() => Promise.resolve()),
    stop,
  };
  let now = 1_000_000;
  const shell = createShell({
    vault,
    clock: () => ({ wallMs: now, monotonicMs: now }),
    sleep: () => Promise.resolve(),
    walletConnect,
    onSaveError: jest.fn(),
  });
  const base: BaseServices = { ...services };
  await render(
    <AppRoot
      shell={shell}
      vault={vault}
      base={base}
      openSystemSettings={jest.fn()}
      {...(inbox ? { inbox } : {})}
    >
      <Wallet />
    </AppRoot>,
  );
  return { shell, stop, advance: (ms: number) => (now += ms) };
}

describe('AppRoot', () => {
  it('draws no cover of its own: the app-switcher cover is native', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    await mount(vault);
    await screen.findByTestId('wallet');
    await act(() => {
      changeAppState?.('inactive');
    });
    expect(screen.queryByTestId('privacy-cover', { includeHiddenElements: true })).toBeNull();
  });

  it('asks for the new password after the update before the wallet shows', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'unlocked', mustSetPassword: true };
    await mount(vault);
    expect(await screen.findByTestId('migration-password')).toBeOnTheScreen();
    expect(screen.queryByTestId('wallet')).toBeNull();
  });

  it('shows the device warning once before the lock screen and never blocks', async () => {
    const vault = fakeVault({
      stores: { A: document, B: document },
      integrity: { device: 'compromised', app: 'verified', signals: ['su_binary'] },
    });
    vault.results.unlock = { status: 'cancelled' };
    await mount(vault);
    expect(await screen.findByTestId('device-warning')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('device-understand'));
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    expect(screen.getByTestId('lock-notice')).toBeOnTheScreen();
  });

  it('shows the welcome flow when no wallet exists', async () => {
    await mount(fakeVault({ exists: false }));
    expect(await screen.findByText(copy.onboarding.welcomeTitle)).toBeOnTheScreen();
  });

  it('says the wallet is erased before setup starts again, once', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    const { shell } = await mount(vault);
    await screen.findByTestId('wallet');
    await act(async () => {
      await shell.erase('password', 'welcome');
    });
    expect(await screen.findByTestId('wallet-erased')).toBeOnTheScreen();
    expect(screen.queryByText(copy.onboarding.welcomeTitle)).toBeNull();
    await fireEvent.press(screen.getByTestId('erased-continue'));
    expect(await screen.findByText(copy.onboarding.welcomeTitle)).toBeOnTheScreen();
  });

  it('shows the lock screen, then the wallet with the unlocked persona', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    await mount(vault);
    expect(await screen.findByTestId('wallet')).toHaveTextContent('seen');
    expect(announce).toHaveBeenCalledWith(copy.lock.unlockedAnnouncement);
  });

  it('never renders the wallet while locked', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    await mount(vault);
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    expect(screen.queryByTestId('wallet')).toBeNull();
  });

  it('locks after the delay, tears down WalletConnect and shows the lock screen', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    const parts = await mount(vault);
    await screen.findByTestId('wallet');
    vault.results.unlock = { status: 'cancelled' };
    await act(() => {
      changeAppState?.('background');
    });
    parts.advance(120_000);
    await act(() => {
      changeAppState?.('active');
    });
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    expect(screen.queryByTestId('wallet')).toBeNull();
    expect(parts.stop).toHaveBeenCalled();
  });

  it("forgets the open persona's own nodes when the wallet locks", async () => {
    const services = testServices();
    const setUserUrls = jest.spyOn(services.access, 'setUserUrls');
    const own = encodeDocument({
      persona: {
        ...emptyPersona,
        historyNoteSeen: true,
        rpcUrls: { '11155111': 'https://mine.example' },
      },
      settings: defaultSettings,
    });
    const vault = fakeVault({ stores: { A: own, B: document } });
    const { shell } = await mount(vault, undefined, services);
    await screen.findByTestId('wallet');
    // The lock screen asks to unlock at once; refusing keeps the wallet locked.
    vault.results.unlock = { status: 'cancelled' };
    expect(setUserUrls).toHaveBeenLastCalledWith({ 11155111: 'https://mine.example' });
    await act(() => shell.lock());
    expect(setUserUrls).toHaveBeenLastCalledWith({});
  });

  it('follows the phone locking: the wallet closes at once and the lock screen shows', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    const parts = await mount(vault);
    await screen.findByTestId('wallet');
    vault.results.unlock = { status: 'cancelled' };
    await act(() => {
      vault.fireDeviceLock();
    });
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    expect(screen.queryByTestId('wallet')).toBeNull();
    expect(parts.stop).toHaveBeenCalled();
  });

  it('stops listening for the phone locking when it unmounts', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    await mount(vault);
    await screen.findByTestId('wallet');
    await screen.unmount();
    await act(() => {
      vault.fireDeviceLock();
    });
    expect(vault.calls).not.toContain('lock');
  });

  it('tells the lock screen when a connection link is waiting, and not before', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    const inbox = createLinkInbox();
    await mount(vault, inbox);
    await screen.findByTestId('lock-screen');
    expect(screen.queryByTestId('lock-notice')).toBeNull();
    await act(() => {
      inbox.put('wc:topic@2?relay-protocol=irn&symKey=abc');
    });
    expect(screen.getByText(copy.lock.connectionNotice)).toBeOnTheScreen();
  });

  it('closes an unreadable store and offers to try again', async () => {
    const vault = fakeVault({ stores: { A: btoa('x'), B: btoa('x') } });
    await mount(vault);
    expect(await screen.findByTestId('shell-unreadable')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(copy.common.retry));
    // Trying again goes back through the password, as any open does.
    await screen.findByTestId('shell-unreadable');
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(2);
  });

  it('says so when this build has no signer', async () => {
    const vault = fakeVault();
    vault.walletExists = () => {
      throw new Error('none');
    };
    await mount(vault);
    expect(await screen.findByTestId('shell-unavailable')).toBeOnTheScreen();
  });
});
