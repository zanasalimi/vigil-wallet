import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import type { PairingBook } from '../../modules/signer';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { backupCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { shortDate } from '../wallet/backupSummary';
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
    onRestoreGuardianWords: jest.fn(),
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

describe('BackupScreen cards', () => {
  it('shows two separate cards with their own status, and says they are two sets', async () => {
    await mount();
    expect(screen.getByRole('header', { name: backupCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.body)).toBeOnTheScreen();
    expect(
      screen.getByLabelText(`${backupCopy.wallet.title}. ${backupCopy.wallet.missing}`),
    ).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.separate)).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.guardian.title)).toBeOnTheScreen();
  });

  it('warns once with the cost of losing the phone and offers Back up now', async () => {
    await mount();
    expect(screen.getByTestId('backup-banner')).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.notBackedUpBody)).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.backUpNow)).toBeOnTheScreen();
  });

  it('shows the date the wallet words were backed up and drops the warning', async () => {
    await mount({ backup: { phrase: { state: 'checked', atMs: dec8 }, file: null } });
    expect(
      screen.getByLabelText(`${backupCopy.wallet.title}. ${backupCopy.wallet.ok(shortDate(dec8))}`),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('backup-banner')).toBeNull();
  });

  it('shows the later of the phrase and the file, and no date for imported words', async () => {
    await mount({
      backup: { phrase: { state: 'checked', atMs: dec8 }, file: { atMs: dec10 } },
    });
    expect(screen.getByText(backupCopy.wallet.ok(shortDate(dec10)))).toBeOnTheScreen();
    await screen.unmount();
    await mount({ backup: { phrase: { state: 'imported' }, file: null } });
    expect(screen.getByText(backupCopy.wallet.ok(null))).toBeOnTheScreen();
  });

  it('always shows the guardian card, with the before-guarding line and no banner for it', async () => {
    await mount();
    expect(screen.getByText(backupCopy.guardian.beforeGuarding)).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.guardian.row)).toBeOnTheScreen();
    expect(screen.getByText(backupCopy.guardian.restore)).toBeOnTheScreen();
  });

  it('says plainly that the guardian words are missing on a phone that guards', async () => {
    await mount({}, fakeVault({ book: guardianBook }));
    expect(
      within(screen.getByTestId('backup-guardian-show')).getByText(backupCopy.guardian.needed),
    ).toBeOnTheScreen();
    expect(screen.queryByText(backupCopy.guardian.beforeGuarding)).toBeNull();
  });

  it('shows the date the guardian words were backed up', async () => {
    await mount({ guardianWords: { state: 'checked', atMs: dec10 } });
    expect(screen.getByText(backupCopy.guardian.ok(shortDate(dec10)))).toBeOnTheScreen();
  });

  it('renders the same cards whichever wallet is open', async () => {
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
    await fireEvent.press(screen.getByTestId('backup-phrase'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(persona.get().backup.phrase.state).toBe('none');
    vault.results.phrase = 'checked';
    await fireEvent.press(screen.getByTestId('backup-phrase'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(persona.get().backup.phrase.state).toBe('checked');
  });

  it('Back up now opens the same native phrase view', async () => {
    const { vault } = await mount();
    await fireEvent.press(screen.getByText(backupCopy.backUpNow));
    expect(vault.calls).toContain('showRecoveryPhrase');
  });

  it('seals and exports the file and records the date', async () => {
    const { vault, persona } = await mount();
    await fireEvent.press(screen.getByTestId('backup-file'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(vault.calls).toEqual(['sealBackup', 'exportBackup']);
    expect(persona.get().backup.file).not.toBeNull();
  });

  it.each([
    ['cancelled seal', 'sealBackup', { status: 'cancelled' }],
    ['cancelled export', 'exportBackup', 'cancelled'],
  ] as const)('records nothing and says nothing after a %s', async (_name, key, value) => {
    const vault = fakeVault();
    (vault.results as Record<string, unknown>)[key] = value;
    const { persona } = await mount({}, vault);
    await fireEvent.press(screen.getByTestId('backup-file'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(persona.get().backup.file).toBeNull();
    expect(screen.queryByText(backupCopy.wallet.saveFailed)).toBeNull();
  });

  it('says a failed save in words and keeps the file row usable', async () => {
    const vault = fakeVault();
    vault.results.sealBackup = { status: 'failed', reason: 'internal' };
    await mount({}, vault);
    await fireEvent.press(screen.getByTestId('backup-file'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(backupCopy.wallet.saveFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('backup-file')).not.toBeDisabled();
  });

  it('shows one paper-only guardian row and no cloud anywhere', async () => {
    await mount();
    expect(screen.getByText(backupCopy.wallet.fileHint)).toBeOnTheScreen();
    expect(screen.queryByText(/cloud|icloud|google drive/i)).toBeNull();
    expect(screen.queryByTestId('backup-guardian-check')).toBeNull();
  });

  it('drops the restore row once the guardian words are checked', async () => {
    await mount({ guardianWords: { state: 'checked', atMs: dec10 } });
    expect(screen.queryByTestId('backup-guardian-restore')).toBeNull();
  });

  it('opens the guardian words screens', async () => {
    const props = await mount();
    await fireEvent.press(screen.getByTestId('backup-guardian-show'));
    await fireEvent.press(screen.getByTestId('backup-guardian-restore'));
    expect(props.onShowGuardianWords).toHaveBeenCalledTimes(1);
    expect(props.onRestoreGuardianWords).toHaveBeenCalledTimes(1);
  });
});

describe('BackupScreen slow actions', () => {
  it('says what is happening after two seconds and offers Keep waiting after ten', async () => {
    jest.useFakeTimers();
    const vault = fakeVault();
    vault.showRecoveryPhrase = () => new Promise(() => undefined);
    await mount({}, vault);
    await fireEvent.press(screen.getByTestId('backup-phrase'));
    expect(screen.queryByText(backupCopy.wallet.opening)).toBeNull();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText(backupCopy.wallet.opening)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(backupCopy.stuck)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(backupCopy.keepWaiting));
    expect(screen.queryByText(backupCopy.stuck)).toBeNull();
  });

  it('says Saving for the file', async () => {
    jest.useFakeTimers();
    const vault = fakeVault();
    vault.sealBackup = () => new Promise(() => undefined);
    await mount({}, vault);
    await fireEvent.press(screen.getByTestId('backup-file'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText(backupCopy.wallet.saving)).toBeOnTheScreen();
  });
});
