import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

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

  it('says only the words, or only the file, when only one is done', async () => {
    await mount({ backup: { phrase: { state: 'checked', atMs: dec8 }, file: null } });
    expect(screen.getByText(backupCopy.hero.wordsOnly(fullDate(dec8)))).toBeOnTheScreen();
    await screen.unmount();
    await mount({ backup: { phrase: { state: 'none' }, file: { atMs: dec10 } } });
    expect(screen.getByText(backupCopy.hero.fileOnly(fullDate(dec10)))).toBeOnTheScreen();
  });

  it('names no date for words that were typed in', async () => {
    await mount({ backup: { phrase: { state: 'imported' }, file: null } });
    expect(screen.getAllByText(backupCopy.words.imported)).toHaveLength(2);
  });

  it('shows the offline banner that says nothing here needs a connection', async () => {
    const persona = createStore<PersonaData>({ ...emptyPersona });
    const services = testServices({ vault: fakeVault(), persona });
    services.connectivity.set({ offline: true });
    await services.book.refresh();
    await render(
      <WalletProvider services={services}>
        <BackupScreen onBack={jest.fn()} onShowGuardianWords={jest.fn()} />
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

  it('seals and exports the file, records the date and shows Saved', async () => {
    jest.useFakeTimers();
    const { vault, persona } = await mount();
    await press('backup-file');
    expect(screen.getByLabelText(backupCopy.file.button.busy)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1100);
    });
    expect(vault.calls).toEqual(['sealBackup', 'exportBackup']);
    expect(persona.get().backup.file).not.toBeNull();
    expect(screen.getByLabelText(backupCopy.file.button.done)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1600);
    });
    expect(screen.getByLabelText(backupCopy.file.button.idle)).toBeOnTheScreen();
  });

  it.each([
    ['cancelled seal', 'sealBackup', { status: 'cancelled' }],
    ['cancelled export', 'exportBackup', 'cancelled'],
  ] as const)('records nothing and says nothing after a %s', async (_name, key, value) => {
    jest.useFakeTimers();
    const vault = fakeVault();
    (vault.results as Record<string, unknown>)[key] = value;
    const { persona } = await mount({}, vault);
    await press('backup-file');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1100);
    });
    expect(persona.get().backup.file).toBeNull();
    expect(screen.queryByTestId('backup-failed')).toBeNull();
    expect(screen.getByLabelText(backupCopy.file.button.idle)).toBeOnTheScreen();
  });

  it('says a failed save in a banner and the hero, keeps the paper reassurance and lets it be retried', async () => {
    jest.useFakeTimers();
    const vault = fakeVault();
    vault.results.sealBackup = { status: 'failed', reason: 'internal' };
    await mount({}, vault);
    await press('backup-file');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1100);
    });
    expect(screen.getByText(backupCopy.banners.failed.message)).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.hero.failedLine)).toBeOnTheScreen();
    expect(screen.getByLabelText(backupCopy.file.button.error)).toBeOnTheScreen();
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
