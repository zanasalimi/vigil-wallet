import { act, render, screen } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';

import type { BaseServices } from '../app/createServices';
import { secretFieldHarness } from '../../test/fakes/secretField';
import { testServices } from '../../test/fakes/services';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { encodeDocument } from '../store/document';
import { emptyPersona } from '../store/persona';
import { defaultSettings } from '../wallet/settings';
import { AppRoot } from './AppRoot';
import { createShell, type Shell } from './controller';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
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

beforeEach(() => {
  secretFieldHarness.reset();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }));
});
afterEach(() => {
  jest.restoreAllMocks();
});

function newShell(vault: FakeVault): Shell {
  return createShell({
    vault,
    clock: () => ({ wallMs: 1_000_000, monotonicMs: 1_000_000 }),
    sleep: () => Promise.resolve(),
    walletConnect: null,
    onSaveError: jest.fn(),
  });
}

function root(shell: Shell, vault: FakeVault) {
  const base: BaseServices = { ...testServices() };
  return (
    <AppRoot shell={shell} vault={vault} base={base} openSystemSettings={jest.fn()}>
      <Text testID="wallet">wallet</Text>
    </AppRoot>
  );
}

// An Android relaunch mounts the new root first and unmounts the old one last, both on the
// same JavaScript runtime and so the same app instance.
describe('a second root on the same app', () => {
  it('keeps the open wallet and does not open the store a second time', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    const shell = newShell(vault);
    const first = await render(root(shell, vault));
    await screen.findByTestId('wallet');

    const second = await render(root(shell, vault));
    await first.unmount();

    expect(await second.findByTestId('wallet')).toBeOnTheScreen();
    expect(vault.calls.filter((call) => call === 'openStore')).toHaveLength(1);
  });

  it('opens the wallet from the second root when the password is typed there', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.results.unlock = { status: 'cancelled' };
    const shell = newShell(vault);
    const first = await render(root(shell, vault));
    await screen.findByTestId('lock-screen');

    const second = await render(root(shell, vault));
    await first.unmount();
    await second.findByTestId('lock-screen');
    vault.unlocked = true;
    await act(() => {
      secretFieldHarness.emit({ outcome: 'unlocked', mustSetPassword: false });
    });

    expect(await second.findByTestId('wallet')).toBeOnTheScreen();
    expect(shell.phase.get().kind).toBe('unlocked');
  });
});

describe('the shell', () => {
  it('lets a typed password open the wallet while a biometric prompt never answers', async () => {
    const vault = fakeVault({ stores: { A: document, B: document } });
    vault.unlock = () => new Promise(() => undefined);
    const shell = newShell(vault);
    shell.start();
    void shell.unlock();

    vault.unlocked = true;
    await act(async () => {
      await shell.opened(false);
    });

    expect(shell.phase.get().kind).toBe('unlocked');
  });
});
