import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { WalletsState } from '../wallet/useWallets';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import type { PairingBook } from '../../modules/signer';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { backupCopy } from '../copy/backup';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { fullDate } from '../wallet/backupSummary';
import { BackupScreen, type BackupScreenProps } from './BackupScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
let mockWallets: WalletsState = { status: 'loading' };
const mockRefresh = jest.fn();
jest.mock('../wallet/useWallets', () => ({
  ...jest.requireActual<typeof import('../wallet/useWallets')>('../wallet/useWallets'),
  useWallets: () => ({ state: mockWallets, dropped: [], refresh: mockRefresh }),
}));
beforeEach(() => {
  mockWallets = { status: 'loading' };
  mockRefresh.mockClear();
});
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const dec8 = Date.UTC(2026, 11, 8, 12);
const dec10 = Date.UTC(2026, 11, 10, 12);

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

async function mount(
  data: Partial<PersonaData> = {},
  vault: FakeVault = fakeVault(),
  props: Partial<BackupScreenProps> = {},
) {
  const persona = createStore<PersonaData>({ ...emptyPersona, ...data });
  const services = testServices({ vault, persona });
  await services.book.refresh();
  const handlers = {
    onBack: jest.fn(),
    onShowGuardianWords: jest.fn(),
    onSaveFile: jest.fn(),
    ...props,
  };
  await render(
    <WalletProvider services={services}>
      <BackupScreen {...handlers} />
    </WalletProvider>,
  );
  return { vault, persona, services, ...handlers };
}

afterEach(() => {
  jest.useRealTimers();
});

async function press(id: string) {
  await fireEvent.press(screen.getByTestId(id));
  await act(async () => {
    await Promise.resolve();
  });
}

describe('BackupScreen hero and rows', () => {
  const ready = (backupStale: boolean): WalletsState => ({
    status: 'ready',
    wallets: [],
    limit: 8,
    keysExhausted: false,
    discoveryPending: false,
    backupStale,
    unlisted: 0,
  });

  it('says the backup file needs updating once an import changed the list', async () => {
    mockWallets = ready(true);
    await mount();
    const row = screen.getByTestId('backup-file-row');
    expect(within(row).getByText(backupCopy.file.stale)).toBeOnTheScreen();
    expect(within(row).getByText(backupCopy.file.button.stale)).toBeOnTheScreen();
  });

  it('keeps the plain file line while the list is current', async () => {
    mockWallets = ready(false);
    await mount();
    const row = screen.getByTestId('backup-file-row');
    expect(within(row).getByText(backupCopy.file.none)).toBeOnTheScreen();
    expect(within(row).getByText(backupCopy.file.button.idle)).toBeOnTheScreen();
  });

  it('shows the not-backed-up hero with the cost of a lost phone, and no extra banner', async () => {
    await mount();
    expect(screen.getByRole('header', { name: backupCopy.title })).toBeOnTheScreen();
    expect(
      screen.getByLabelText(`${backupCopy.hero.none}. ${backupCopy.hero.noneLine}`),
    ).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.words.missing)).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.file.none)).toBeOnTheScreen();
    expect(screen.queryByTestId('backup-banner')).toBeNull();
    expect(screen.getByText(backupCopy.separate)).toBeOnTheScreen();
  });

  it('says both dates, with the year, once the words and the file are done', async () => {
    await mount({
      backup: { phrase: { state: 'checked', atMs: dec8 }, file: { atMs: dec10 } },
    });
    expect(
      screen.getByLabelText(
        `${backupCopy.hero.ok}. ${backupCopy.hero.both(fullDate(dec8), fullDate(dec10))}`,
      ),
    ).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.words.done(fullDate(dec8)))).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.file.saved(fullDate(dec10)))).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('backup-phrase')).getByText(backupCopy.words.badgeDone),
    ).toBeOnTheScreen();
  });

  it('never says backed up while the file row says it is not saved yet', async () => {
    await mount({ backup: { phrase: { state: 'checked', atMs: dec8 }, file: null } });
    const hero = within(screen.getByTestId('backup-hero'));
    expect(hero.getByText(backupCopy.hero.partial)).toBeOnTheScreen();
    expect(hero.queryByText(backupCopy.hero.ok)).toBeNull();
    expect(hero.getByText(backupCopy.hero.todoLine(backupCopy.hero.todo.file))).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.file.none)).toBeOnTheScreen();
  });

  it('asks for the words when only the file is done', async () => {
    await mount({ backup: { phrase: { state: 'none' }, file: { atMs: dec10 } } });
    expect(
      screen.getByText(backupCopy.hero.todoLine(backupCopy.hero.todo.words)),
    ).toBeOnTheScreen();
  });

  it('asks for a new file when a change since the last save made it stale', async () => {
    mockWallets = ready(true);
    await mount({ backup: { phrase: { state: 'checked', atMs: dec8 }, file: { atMs: dec10 } } });
    expect(
      screen.getByText(backupCopy.hero.todoLine(backupCopy.hero.todo.fileStale)),
    ).toBeOnTheScreen();
  });

  it('counts the guardian words once this phone guards a vault', async () => {
    mockWallets = ready(false);
    await mount(
      { backup: { phrase: { state: 'checked', atMs: dec8 }, file: { atMs: dec10 } } },
      fakeVault({ book: guardianBook }),
    );
    expect(
      within(screen.getByTestId('backup-hero')).getByText(
        backupCopy.hero.todoLine(backupCopy.hero.todo.guardian),
      ),
    ).toBeOnTheScreen();
  });

  it('names only the file date for words that were typed in once the file is saved', async () => {
    await mount({ backup: { phrase: { state: 'imported' }, file: { atMs: dec10 } } });
    expect(screen.getByText(backupCopy.hero.fileOnly(fullDate(dec10)))).toBeOnTheScreen();
    expect(screen.getAllByText(backupCopy.words.imported)).toHaveLength(1);
  });

  it('shows the offline banner that says nothing here needs a connection', async () => {
    const persona = createStore<PersonaData>({ ...emptyPersona });
    const services = testServices({ vault: fakeVault(), persona });
    services.connectivity.set({ offline: true });
    await services.book.refresh();
    await render(
      <WalletProvider services={services}>
        <BackupScreen onBack={jest.fn()} onShowGuardianWords={jest.fn()} onSaveFile={jest.fn()} />
      </WalletProvider>,
    );
    expect(screen.getByText(backupCopy.banners.offline.message)).toBeOnTheScreen();
  });

  it('shows no offline banner while online', async () => {
    await mount();
    expect(screen.queryByTestId('backup-offline')).toBeNull();
  });

  it('has no restore row for guardian words: that entry lives on the Vault tab', async () => {
    await mount();
    expect(screen.queryByTestId('backup-guardian-restore')).toBeNull();
  });
});

describe('BackupScreen guardian words', () => {
  it('says before guarding that it is paper only and not yet written', async () => {
    await mount();
    expect(screen.getByText(backupCopy.guardian.notYet)).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.guardian.row)).toBeOnTheScreen();
  });

  it('does not call the guardian words "not backed up" while the hero asks for nothing about them', async () => {
    await mount({});
    const row = within(screen.getByTestId('backup-guardian-show'));
    expect(row.getByText(backupCopy.guardian.notNeeded)).toBeOnTheScreen();
    expect(row.queryByText(backupCopy.guardian.missing)).toBeNull();
  });

  it('flags the guardian words as missing once this phone guards a vault', async () => {
    await mount({}, fakeVault({ book: guardianBook }));
    const row = within(screen.getByTestId('backup-guardian-show'));
    expect(row.getByText(backupCopy.guardian.missing)).toBeOnTheScreen();
  });

  it('names the people who need a new guardian when this phone guards their vaults', async () => {
    await mount({}, fakeVault({ book: guardianBook }));
    expect(
      within(screen.getByTestId('backup-guardian-show')).getByText(
        backupCopy.guardian.needed('Ana'),
      ),
    ).toBeOnTheScreen();
  });

  it('shows the date the guardian words were written down', async () => {
    await mount({ guardianWords: { state: 'checked', atMs: dec10 } });
    expect(screen.getByText(backupCopy.guardian.ok(fullDate(dec10)))).toBeOnTheScreen();
  });

  it('opens the guardian words', async () => {
    const props = await mount();
    await fireEvent.press(screen.getByTestId('backup-guardian-show'));
    expect(props.onShowGuardianWords).toHaveBeenCalledTimes(1);
  });

  it('renders the same page whichever wallet is open', async () => {
    await mount();
    const first = screenTexts();
    await screen.unmount();
    await mount({ duressSet: true });
    expect(screenTexts()).toEqual(first);
  });
});

describe('BackupScreen actions', () => {
  it('opens the phrase natively and records it only after a passed check', async () => {
    const vault = fakeVault();
    vault.results.phrase = 'done';
    const { persona } = await mount({}, vault);
    await press('backup-phrase');
    expect(persona.get().backup.phrase.state).toBe('none');
    vault.results.phrase = 'checked';
    await press('backup-phrase');
    expect(persona.get().backup.phrase.state).toBe('checked');
  });

  it('opens the save page from the file row, and seals nothing itself', async () => {
    const onSaveFile = jest.fn();
    const vault = fakeVault();
    await mount({}, vault, { onSaveFile });
    await press('backup-file');
    expect(onSaveFile).toHaveBeenCalledTimes(1);
    expect(vault.calls).toEqual([]);
  });

  it('says a failed save in a banner and the hero, keeping the paper reassurance', async () => {
    await mount({}, fakeVault(), { failed: true });
    expect(screen.getByText(backupCopy.banners.failed.message)).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.hero.failedLine)).toBeOnTheScreen();
    expect(screen.getByTestId('backup-file')).toBeEnabled();
  });

  it('shows no cloud anywhere', async () => {
    await mount();
    expect(screen.queryByText(/cloud|icloud|google drive/i)).toBeNull();
  });
});

describe('BackupScreen slow actions', () => {
  it('says what is happening after two seconds and offers Keep waiting after ten', async () => {
    jest.useFakeTimers();
    const vault = fakeVault();
    vault.showRecoveryPhrase = () => new Promise(() => undefined);
    await mount({}, vault);
    await fireEvent.press(screen.getByTestId('backup-phrase'));
    expect(screen.queryByText(backupCopy.opening)).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText(backupCopy.opening)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(backupCopy.stuck)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(backupCopy.keepWaiting));
    expect(screen.queryByText(backupCopy.stuck)).toBeNull();
  });
});
