import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { eraseCopy } from '../copy/settings';
import { emptyPersona, markPhraseChecked } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { ResetScreen } from './ResetScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

async function mount(
  backedUp: boolean,
  reset: () => Promise<boolean> = () => Promise.resolve(true),
  duress = false,
) {
  const resetFn = jest.fn(reset);
  const vault = fakeVault();
  const persona = createStore({
    ...emptyPersona,
    duressSet: duress,
    backup: backedUp ? markPhraseChecked(emptyPersona.backup, 1) : emptyPersona.backup,
  });
  const services = testServices({
    vault,
    persona,
    lifecycle: { lock: jest.fn(), reset: resetFn },
  });
  const onBackUp = jest.fn();
  await render(
    <WalletProvider services={services}>
      <ResetScreen onBack={jest.fn()} onBackUp={onBackUp} />
    </WalletProvider>,
  );
  return { reset: resetFn, onBackUp, vault };
}

async function hold(id: string) {
  await fireEvent(screen.getByTestId(id), 'pressIn');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1300);
  });
}

describe('ResetScreen', () => {
  it('names the one verb and says what is lost and what stays', async () => {
    const { vault } = await mount(true);
    expect(screen.getByRole('header', { name: eraseCopy.title })).toBeOnTheScreen();
    expect(screen.getAllByText(eraseCopy.body)).toHaveLength(1);
    for (const row of eraseCopy.rows) expect(screen.getByText(row.text)).toBeOnTheScreen();
    expect(screen.queryByText(/reset/i)).toBeNull();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('shows the backup status in words', async () => {
    await mount(true);
    expect(screen.getByLabelText(new RegExp(eraseCopy.backedUp))).toBeOnTheScreen();
  });

  it('erases only after a full hold when a backup exists', async () => {
    const { reset } = await mount(true);
    expect(screen.queryByText(eraseCopy.understand)).toBeNull();
    await fireEvent.press(screen.getByTestId('reset-hold'));
    expect(reset).not.toHaveBeenCalled();
    await hold('reset-hold');
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('without a backup, offers Back up first and holds the erase until the person agrees', async () => {
    const { reset, onBackUp } = await mount(false);
    expect(screen.getByLabelText(new RegExp(eraseCopy.notBackedUp))).toBeOnTheScreen();
    expect(screen.getByText(eraseCopy.notBackedUpBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(eraseCopy.backUpFirst));
    expect(onBackUp).toHaveBeenCalledTimes(1);
    await hold('reset-hold');
    expect(reset).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(eraseCopy.understand));
    await hold('reset-hold');
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('says Erasing after two seconds and offers Keep waiting after ten', async () => {
    await mount(true, () => new Promise(() => undefined));
    await hold('reset-hold');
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
    await hold('reset-hold');
    expect(screen.queryByText(eraseCopy.failed)).toBeNull();
  });

  it('says a failed erase in words', async () => {
    await mount(true, () => Promise.reject(new Error('native')));
    await hold('reset-hold');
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
