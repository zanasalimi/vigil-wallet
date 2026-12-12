import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, Text } from 'react-native';

import type { BaseServices } from '../app/createServices';
import { testServices } from '../../test/fakes/services';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { encodeDocument } from '../store/document';
import { emptyPersona } from '../store/persona';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import { defaultSettings } from '../wallet/settings';
import { AppRoot } from './AppRoot';
import { createShell } from './controller';
import { markOwnSheet } from './ownSheet';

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

async function mount(vault: FakeVault) {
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
  const base: BaseServices = { ...testServices() };
  await render(
    <AppRoot shell={shell} vault={vault} base={base} openSystemSettings={jest.fn()}>
      <Wallet />
    </AppRoot>,
  );
  return { shell, stop, advance: (ms: number) => (now += ms) };
}

describe('AppRoot', () => {
  it('shows the welcome flow when no wallet exists', async () => {
    await mount(fakeVault({ exists: false }));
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

  it('covers the app while it is in the background and uncovers it on return', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    await mount(vault);
    await screen.findByTestId('wallet');
    await act(() => {
      changeAppState?.('inactive');
    });
    expect(screen.getByTestId('privacy-cover', { includeHiddenElements: true })).toBeOnTheScreen();
    await act(() => {
      changeAppState?.('active');
    });
    expect(screen.queryByTestId('privacy-cover', { includeHiddenElements: true })).toBeNull();
  });

  it('keeps the screen in view behind a share sheet the app opened itself', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const vault = fakeVault({ stores: { A: document, B: document } });
    await mount(vault);
    await screen.findByTestId('wallet');
    await act(() => {
      changeAppState?.('active');
    });
    markOwnSheet();
    await act(() => {
      changeAppState?.('background');
    });
    expect(screen.queryByTestId('privacy-cover', { includeHiddenElements: true })).toBeNull();
    await act(() => {
      changeAppState?.('active');
    });
    now.mockReturnValue(1_000_000 + 60_000);
    await act(() => {
      changeAppState?.('background');
    });
    expect(screen.getByTestId('privacy-cover', { includeHiddenElements: true })).toBeOnTheScreen();
    now.mockRestore();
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

  it('closes an unreadable store and offers to try again', async () => {
    const vault = fakeVault({ stores: { A: btoa('x'), B: btoa('x') } });
    await mount(vault);
    expect(await screen.findByTestId('shell-unreadable')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(copy.common.retry));
    // Trying again goes back through the PIN, as any open does.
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
