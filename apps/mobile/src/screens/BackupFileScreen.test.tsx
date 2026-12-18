import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { secretFieldHarness } from '../../test/fakes/secretField';
import { testServices } from '../../test/fakes/services';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { backupPasswordCopy } from '../copy/backup';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { BackupFileScreen } from './BackupFileScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../../modules/signer/secretField', () => ({
  VigilSecretField: jest.requireActual<typeof import('../../test/fakes/secretField')>(
    '../../test/fakes/secretField',
  ).FakeSecretField,
}));

beforeEach(() => {
  jest.useFakeTimers();
  secretFieldHarness.reset();
});
afterEach(() => {
  jest.useRealTimers();
});

async function mount(vault: FakeVault = fakeVault()) {
  const persona = createStore<PersonaData>({ ...emptyPersona });
  const services = testServices({ vault, persona });
  const onLeave = jest.fn();
  await render(
    <WalletProvider services={services}>
      <BackupFileScreen onLeave={onLeave} />
    </WalletProvider>,
  );
  return { vault, persona, onLeave };
}

async function strongAndSave() {
  await act(() => {
    secretFieldHarness.state(false, 4);
  });
  await fireEvent.press(screen.getByTestId('backup-file-save'));
  await act(() => {
    secretFieldHarness.emit({ outcome: 'done' });
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1100);
  });
}

describe('BackupFileScreen', () => {
  it('keeps Save asleep until the password is strong and keeps the screen out of captures', async () => {
    const { vault } = await mount();
    expect(screen.getByTestId('backup-file-save')).toBeDisabled();
    expect(vault.calls).toContain('setScreenSecure:true');
    await act(() => {
      secretFieldHarness.state(false, 3);
    });
    expect(screen.getByTestId('backup-file-save')).toBeEnabled();
  });

  it('asks the field to submit, then seals, exports and records the date', async () => {
    const { vault, persona, onLeave } = await mount();
    await strongAndSave();
    expect(secretFieldHarness.latest()).toMatchObject({ submitSignal: 1 });
    expect(vault.calls).toContain('sealBackup');
    expect(vault.calls).toContain('exportBackup');
    expect(persona.get().backup.file).not.toBeNull();
    expect(screen.getByLabelText(backupPasswordCopy.save.done)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(800);
    });
    expect(onLeave).toHaveBeenCalledWith(false);
  });

  it.each([
    ['cancelled seal', 'sealBackup', { status: 'cancelled' }],
    ['cancelled export', 'exportBackup', 'cancelled'],
  ] as const)('records nothing and says nothing after a %s', async (_name, key, value) => {
    const vault = fakeVault();
    (vault.results as Record<string, unknown>)[key] = value;
    const { persona } = await mount(vault);
    await strongAndSave();
    expect(persona.get().backup.file).toBeNull();
    expect(screen.queryByTestId('backup-file-message')).toBeNull();
    expect(screen.getByLabelText(backupPasswordCopy.save.idle)).toBeOnTheScreen();
  });

  it('says a failure in words, shakes the button and leaves with the failure on Back', async () => {
    const vault = fakeVault();
    vault.results.sealBackup = { status: 'failed', reason: 'internal' };
    const { onLeave } = await mount(vault);
    await strongAndSave();
    expect(screen.getByLabelText(backupPasswordCopy.save.error)).toBeOnTheScreen();
    expect(screen.getByTestId('backup-file-message')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(onLeave).toHaveBeenCalledWith(true);
  });
});
