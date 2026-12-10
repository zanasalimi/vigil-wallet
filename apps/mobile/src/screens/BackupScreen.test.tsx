import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { BackupScreen } from './BackupScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

async function mount(vault: FakeVault = fakeVault(), backup = emptyPersona.backup) {
  const persona = createStore({ ...emptyPersona, backup });
  const services = testServices({ vault, persona });
  await render(
    <WalletProvider services={services}>
      <BackupScreen onBack={jest.fn()} />
    </WalletProvider>,
  );
  return { vault, persona, services };
}

describe('BackupScreen', () => {
  it('shows nothing backed up for a new wallet', async () => {
    await mount();
    expect(screen.getByText(copy.backup.phraseNone)).toBeOnTheScreen();
    expect(screen.getByText(copy.backup.fileNone)).toBeOnTheScreen();
    expect(screen.getByText(copy.backup.saveFile)).toBeOnTheScreen();
  });

  it('shows each kind of status', async () => {
    await mount(fakeVault(), {
      phrase: { state: 'imported' },
      file: { atMs: Date.UTC(2026, 11, 8, 12) },
    });
    expect(screen.getByText(copy.backup.phraseImported)).toBeOnTheScreen();
    expect(screen.queryByText(copy.backup.fileNone)).toBeNull();
    expect(screen.getByText(copy.backup.updateFile)).toBeOnTheScreen();
  });

  it('seals, exports and records the file only after the export succeeded', async () => {
    const { vault, persona, services } = await mount();
    await fireEvent.press(screen.getByTestId('backup-save'));
    await screen.findByText(copy.backup.updateFile);
    expect(vault.calls).toEqual(['sealBackup', 'exportBackup']);
    expect(persona.get().backup.file).toEqual({ atMs: services.nowMs() });
  });

  it.each([
    [
      'a failed seal',
      (vault: FakeVault) => (vault.results.sealBackup = { status: 'failed', reason: 'memory' }),
    ],
    ['a failed export', (vault: FakeVault) => (vault.results.exportBackup = 'failed')],
  ])('shows an error and records nothing after %s', async (_name, arrange) => {
    const vault = fakeVault();
    arrange(vault);
    const { persona } = await mount(vault);
    await fireEvent.press(screen.getByTestId('backup-save'));
    expect(await screen.findByText(copy.backup.saveFailed)).toBeOnTheScreen();
    expect(persona.get().backup.file).toBeNull();
  });

  it('records nothing when the user closes the password or the picker', async () => {
    const vault = fakeVault();
    vault.results.exportBackup = 'cancelled';
    const { persona } = await mount(vault);
    await fireEvent.press(screen.getByTestId('backup-save'));
    await screen.findByText(copy.backup.saveFile);
    expect(persona.get().backup.file).toBeNull();
    expect(screen.queryByText(copy.backup.saveFailed)).toBeNull();
  });

  it('shows the recovery phrase in the native view', async () => {
    const { vault } = await mount();
    await fireEvent.press(screen.getByTestId('backup-phrase'));
    expect(vault.calls).toEqual(['showRecoveryPhrase']);
  });

  it('records the phrase as checked once the 3-word check passes', async () => {
    const vault = fakeVault();
    vault.results.phrase = 'checked';
    const { persona } = await mount(vault);
    await fireEvent.press(screen.getByTestId('backup-phrase'));
    await waitFor(() => {
      expect(persona.get().backup.phrase.state).toBe('checked');
    });
    expect(screen.queryByText(copy.backup.phraseNone)).toBeNull();
  });

  it.each(['done', 'cancelled', 'failed'] as const)(
    'does not record the phrase as checked when the result is %s',
    async (result) => {
      const vault = fakeVault();
      vault.results.phrase = result;
      const { persona } = await mount(vault);
      await fireEvent.press(screen.getByTestId('backup-phrase'));
      await act(() => Promise.resolve());
      expect(persona.get().backup.phrase.state).toBe('none');
    },
  );
});
