import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { copy } from '../copy/copy';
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

async function mount(backedUp: boolean) {
  const reset = jest.fn(() => Promise.resolve(true));
  const persona = createStore({
    ...emptyPersona,
    backup: backedUp ? markPhraseChecked(emptyPersona.backup, 1) : emptyPersona.backup,
  });
  const services = testServices({ persona, lifecycle: { lock: jest.fn(), reset } });
  const onBackUp = jest.fn();
  await render(
    <WalletProvider services={services}>
      <ResetScreen onBack={jest.fn()} onBackUp={onBackUp} />
    </WalletProvider>,
  );
  return { reset, onBackUp };
}

async function hold(id: string) {
  await fireEvent(screen.getByTestId(id), 'pressIn');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1300);
  });
}

describe('ResetScreen', () => {
  it('explains what a reset does', async () => {
    await mount(true);
    expect(screen.getByText(copy.security.resetBody)).toBeOnTheScreen();
  });

  it('resets only after a full hold when a backup exists', async () => {
    const { reset } = await mount(true);
    await fireEvent.press(screen.getByTestId('reset-hold'));
    expect(reset).not.toHaveBeenCalled();
    await hold('reset-hold');
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('blocks a reset without a backup and offers to back up first', async () => {
    const { reset, onBackUp } = await mount(false);
    await fireEvent.press(screen.getByTestId('reset-start'));
    expect(await screen.findByText(copy.security.resetNoBackupTitle)).toBeOnTheScreen();
    expect(screen.getByText(copy.security.resetNoBackupBody)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('reset-backup-first'));
    expect(onBackUp).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });

  it('lets the user reset anyway, but only with a hold', async () => {
    const { reset } = await mount(false);
    await fireEvent.press(screen.getByTestId('reset-start'));
    await screen.findByTestId('reset-anyway');
    await fireEvent.press(screen.getByTestId('reset-anyway'));
    expect(reset).not.toHaveBeenCalled();
    await hold('reset-anyway');
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
