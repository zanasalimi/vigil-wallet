import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { walletIdOf } from '../../test/fakes/wallets';
import { eraseCopy } from '../copy/backup';
import type { PairingBook, Wallet } from '../../modules/signer';
import {
  emptyPersona,
  markFileExported,
  markPhraseChecked,
  type PersonaData,
} from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import type { WalletsState } from '../wallet/useWallets';
import { ResetScreen } from './ResetScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
const guardianBook: PairingBook = {
  pairings: [
    {
      id: 'aa',
      role: 'guardian',
      key: { kind: 'guardian', address: '0x1', index: 0 },
      own: '0x1',
      peer: '0x2',
      peerLabel: 'Ana',
      ownerName: 'Savings',
      chainId: '1',
      cooldownSecs: 1,
      expirationSecs: 1,
      createdAt: '1',
      restored: false,
    },
  ],
  vaults: [],
  successors: [],
};
let mockWallets: WalletsState = { status: 'loading' };
jest.mock('../wallet/useWallets', () => ({
  ...jest.requireActual<typeof import('../wallet/useWallets')>('../wallet/useWallets'),
  useWallets: () => ({ state: mockWallets, dropped: [], refresh: jest.fn() }),
}));

function listed(imported: number, over: { backupStale?: boolean; unlisted?: number } = {}) {
  const wallets = Array.from({ length: imported }, (_, id): Wallet => ({
    id: walletIdOf(id),
    kind: 'imported',
    name: `Imported ${String(id)}`,
    address: '0x0000000000000000000000000000000000000001',
    canSign: true,
    ownsVault: false,
    accountIndex: null,
  }));
  return {
    status: 'ready',
    wallets,
    limit: 8,
    keysExhausted: false,
    discoveryPending: false,
    backupStale: false,
    unlisted: 0,
    ...over,
  } satisfies WalletsState;
}

// Each test mounts the whole wallet context, which can pass 5 s when the full suite runs in parallel.
jest.setTimeout(20_000);

beforeEach(() => {
  mockWallets = listed(0);
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

async function mount(
  backedUp: boolean,
  reset: () => Promise<boolean> = () => Promise.resolve(true),
  duress = false,
  extra: Partial<PersonaData> = {},
  book?: PairingBook,
) {
  const resetFn = jest.fn(reset);
  const vault = fakeVault(book === undefined ? {} : { book });
  const persona = createStore({
    ...emptyPersona,
    duressSet: duress,
    backup: backedUp ? markPhraseChecked(emptyPersona.backup, 1) : emptyPersona.backup,
    ...extra,
  });
  const services = testServices({
    vault,
    persona,
    lifecycle: { lock: jest.fn(), reset: resetFn },
  });
  const onBackUp = jest.fn();
  await services.book.refresh();
  await render(
    <WalletProvider services={services}>
      <ResetScreen onBack={jest.fn()} onBackUp={onBackUp} />
    </WalletProvider>,
  );
  return { reset: resetFn, onBackUp, vault };
}

async function press(id: string) {
  await fireEvent.press(await screen.findByTestId(id));
}

describe('ResetScreen', () => {
  it('names the one verb, lists what happens and keeps the screen private', async () => {
    const { vault } = await mount(true);
    expect(screen.getByRole('header', { name: eraseCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.intro)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.rows.keys)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.rows.money)).toBeOnTheScreen();
    expect(screen.queryByText(/reset/i)).toBeNull();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('goes back with the chevron, as the kit draws it, not with a close cross', async () => {
    await mount(true);
    expect(screen.getByLabelText('Back')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Close')).toBeNull();
  });

  it('sets each consequence in 15 over 20 text beside a 20 icon, as the kit does', async () => {
    await mount(true);
    expect(screen.getByText(eraseCopy.rows.keys)).toHaveStyle({ fontSize: 15, lineHeight: 20 });
    for (const icon of screen.getAllByTestId('reset-row-icon', { includeHiddenElements: true }))
      expect(icon).toHaveProp('width', 20);
  });

  it('shows the backup status in words, with the file date when there is one', async () => {
    await mount(true);
    expect(screen.getByLabelText(new RegExp(eraseCopy.status.ok))).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.status.okLine(true, null))).toBeOnTheScreen();
  });

  it('with a backup there is one red button, and it asks in a dialog before erasing', async () => {
    const { reset } = await mount(true);
    expect(screen.queryByTestId('reset-backup-first')).toBeNull();
    await press('reset-erase');
    expect(reset).not.toHaveBeenCalled();
    expect(await screen.findByText(eraseCopy.dialog.backed.title)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.dialog.backed.body)).toBeOnTheScreen();
    await press('dialog-confirm');
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('Cancel in the dialog erases nothing', async () => {
    const { reset } = await mount(true);
    await press('reset-erase');
    await press('dialog-cancel');
    expect(reset).not.toHaveBeenCalled();
  });

  it('without a backup the main action is Back up first and Erase anyway asks again', async () => {
    const { reset, onBackUp } = await mount(false);
    expect(screen.getByLabelText(new RegExp(eraseCopy.status.none))).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.status.noneLine(null))).toBeOnTheScreen();
    await press('reset-backup-first');
    expect(onBackUp).toHaveBeenCalledTimes(1);
    await press('reset-erase');
    expect(await screen.findByText(eraseCopy.dialog.none.title)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.dialog.none.body(null))).toBeOnTheScreen();
    await press('dialog-cancel');
    expect(onBackUp).toHaveBeenCalledTimes(2);
    expect(reset).not.toHaveBeenCalled();
    await press('reset-erase');
    await press('dialog-confirm');
    expect(reset).toHaveBeenCalledTimes(1);
  });

  describe('keys that words and files do not bring back', () => {
    const fileSaved = markFileExported(markPhraseChecked(emptyPersona.backup, 1), 5);

    it('warns about imported keys newer than the file and leads with Back up first', async () => {
      mockWallets = listed(2, { backupStale: true });
      const { reset, onBackUp } = await mount(true, undefined, false, { backup: fileSaved });
      expect(screen.getByText(eraseCopy.rows.imported(2))).toBeOnTheScreen();
      expect(screen.getByText(eraseCopy.status.partial)).toBeOnTheScreen();
      expect(screen.queryByText(eraseCopy.status.ok)).toBeNull();
      await press('reset-backup-first');
      expect(onBackUp).toHaveBeenCalledTimes(1);
      await press('reset-erase');
      expect(await screen.findByText(eraseCopy.dialog.partial.title)).toBeOnTheScreen();
      await press('dialog-cancel');
      expect(onBackUp).toHaveBeenCalledTimes(2);
      expect(reset).not.toHaveBeenCalled();
    });

    it('says one imported key in the singular', async () => {
      mockWallets = listed(1);
      await mount(true);
      expect(screen.getByText(eraseCopy.rows.imported(1))).toBeOnTheScreen();
      expect(eraseCopy.rows.imported(1)).toMatch(/^1 imported key:/);
    });

    it('treats words alone as not covering imports, since only a file can hold them', async () => {
      mockWallets = listed(1);
      await mount(true);
      expect(screen.getByText(eraseCopy.status.partial)).toBeOnTheScreen();
    });

    it('stays quiet when a file saved after the import covers it', async () => {
      mockWallets = listed(1);
      await mount(true, undefined, false, { backup: fileSaved });
      expect(screen.queryByText(eraseCopy.rows.imported(1))).toBeNull();
      expect(screen.getByText(eraseCopy.status.ok)).toBeOnTheScreen();
      expect(screen.getByTestId('reset-erase')).toBeOnTheScreen();
      expect(screen.queryByTestId('reset-backup-first')).toBeNull();
    });

    it('assumes the worst when the signer cannot list the wallets', async () => {
      mockWallets = { status: 'locked' };
      await mount(true, undefined, false, { backup: fileSaved });
      expect(screen.getByText(eraseCopy.rows.imported(null))).toBeOnTheScreen();
      expect(screen.getByTestId('reset-backup-first')).toBeOnTheScreen();
    });

    it('warns when guardian words are missing for a guarded vault, and not once they are checked', async () => {
      await mount(true, undefined, false, { backup: fileSaved }, guardianBook);
      expect(screen.getByText(eraseCopy.rows.guardianWords)).toBeOnTheScreen();
      expect(screen.getByTestId('reset-backup-first')).toBeOnTheScreen();
      await screen.unmount();
      await mount(
        true,
        undefined,
        false,
        { backup: fileSaved, guardianWords: { state: 'checked', atMs: 2 } },
        guardianBook,
      );
      expect(screen.queryByText(eraseCopy.rows.guardianWords)).toBeNull();
      expect(screen.getByText(eraseCopy.status.ok)).toBeOnTheScreen();
    });

    it('reads the same in both wallets', async () => {
      mockWallets = listed(1, { backupStale: true });
      await mount(true, undefined, false, { backup: fileSaved });
      const first = screenTexts();
      await screen.unmount();
      await mount(true, undefined, true, { backup: fileSaved });
      expect(screenTexts()).toEqual(first);
    });
  });

  it('says Erasing after two seconds and offers Keep waiting after ten', async () => {
    await mount(true, () => new Promise(() => undefined));
    await press('reset-erase');
    await press('dialog-confirm');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getAllByText(eraseCopy.erasing).length).toBeGreaterThan(0);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(eraseCopy.stuck)).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.keepWaiting)).toBeOnTheScreen();
  });

  it('says nothing when the person backs out of the password', async () => {
    await mount(true, () => Promise.resolve(false));
    await press('reset-erase');
    await press('dialog-confirm');
    expect(screen.queryByText(eraseCopy.failed)).toBeNull();
  });

  it('says a failed erase in words', async () => {
    await mount(true, () => Promise.reject(new Error('native')));
    await press('reset-erase');
    await press('dialog-confirm');
    expect(screen.getByText(eraseCopy.failed)).toBeOnTheScreen();
  });

  it('reads the same in both wallets', async () => {
    await mount(true);
    const first = screenTexts();
    await screen.unmount();
    await mount(true, undefined, true);
    expect(screenTexts()).toEqual(first);
  });
});
