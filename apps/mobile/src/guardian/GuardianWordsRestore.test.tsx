import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { guardianWordsCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { noPendingNative } from '../wallet/native';
import { GuardianWordsRestore } from './GuardianWordsRestore';
import type { GuardianWordsCalls, GuardianWordsRestoreResult } from './words';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
// The dot grid runs a frame loop that spins forever under fake timers, so it is stood in for.
jest.mock('../components/DotMatrix', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { DotMatrix: () => <View /> };
});

const restore = guardianWordsCopy.restore;

function calls(
  result: () => Promise<GuardianWordsRestoreResult> = () => Promise.resolve({ status: 'restored' }),
): GuardianWordsCalls {
  return {
    reveal: jest.fn(() => Promise.resolve('checked' as const)),
    check: jest.fn(() => Promise.resolve('checked' as const)),
    restore: jest.fn(result),
  };
}

async function mount(
  words: GuardianWordsCalls | null = calls(),
  options: { offline?: boolean; duress?: boolean } = {},
) {
  const vault = fakeVault();
  const services = testServices({
    vault,
    persona: createStore<PersonaData>({ ...emptyPersona, duressSet: options.duress ?? false }),
    native: { ...noPendingNative, guardianWords: words },
  });
  services.connectivity.set({ offline: options.offline ?? false });
  const onRestored = jest.fn();
  const onWalletWords = jest.fn();
  const onBack = jest.fn();
  await render(
    <WalletProvider services={services}>
      <GuardianWordsRestore onRestored={onRestored} onWalletWords={onWalletWords} onBack={onBack} />
    </WalletProvider>,
  );
  return { vault, onRestored, onWalletWords, onBack };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('GuardianWordsRestore', () => {
  it('asks which words first, guardian words chosen, and keeps the screen out of captures', async () => {
    const { vault } = await mount();
    expect(screen.getByRole('header', { name: restore.title })).toBeOnTheScreen();
    expect(screen.getByText(restore.body)).toBeOnTheScreen();
    expect(screen.getByText(restore.question)).toBeOnTheScreen();
    expect(screen.getByTestId('restore-guardian')).toBeSelected();
    expect(screen.getByTestId('restore-wallet')).not.toBeSelected();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('sends wallet words to the wallet restore and never to the guardian window', async () => {
    const words = calls();
    const { onWalletWords } = await mount(words);
    await fireEvent.press(screen.getByTestId('restore-wallet'));
    await fireEvent.press(screen.getByText(restore.continue));
    expect(onWalletWords).toHaveBeenCalledTimes(1);
    expect(words.restore).not.toHaveBeenCalled();
  });

  it('opens the native guardian words window and moves on once restored', async () => {
    const words = calls();
    const { onRestored } = await mount(words);
    await fireEvent.press(screen.getByText(restore.continue));
    await act(async () => {
      await Promise.resolve();
    });
    expect(words.restore).toHaveBeenCalledTimes(1);
    expect(screen.getByText(restore.done)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(restore.continue));
    expect(onRestored).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['wrong_set', restore.wrongSet],
    ['invalid_set', restore.invalidSet],
    ['already_guarding', restore.already],
    ['internal', restore.failed],
  ] as const)('says %s in words and lets the person try again', async (reason, words) => {
    await mount(calls(() => Promise.resolve({ status: 'failed', reason })));
    await fireEvent.press(screen.getByText(restore.continue));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(words)).toBeOnTheScreen();
    expect(screen.getByText(restore.continue)).toBeOnTheScreen();
  });

  it('stays on the screen when the window is cancelled', async () => {
    const { onRestored } = await mount(calls(() => Promise.resolve({ status: 'cancelled' })));
    await fireEvent.press(screen.getByText(restore.continue));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onRestored).not.toHaveBeenCalled();
    expect(screen.queryByText(restore.failed)).toBeNull();
  });

  it('says Restoring after two seconds and offers Keep waiting after ten', async () => {
    await mount(calls(() => new Promise(() => undefined)));
    await fireEvent.press(screen.getByText(restore.continue));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText(restore.working)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(restore.keepWaiting)).toBeOnTheScreen();
    expect(screen.getByText(restore.cancel)).toBeOnTheScreen();
  });

  it('explains which words are which in a sheet', async () => {
    await mount();
    await fireEvent.press(screen.getByText(restore.help));
    expect(screen.getByText(guardianWordsCopy.explainer)).toBeOnTheScreen();
  });

  it('works offline and says what the next step needs', async () => {
    const words = calls();
    await mount(words, { offline: true });
    expect(screen.getByText(restore.offlineNote)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(restore.continue));
    expect(words.restore).toHaveBeenCalledTimes(1);
  });

  it('cannot continue where this build has no guardian words window', async () => {
    await mount(null);
    expect(screen.getByText(restore.continue)).toBeDisabled();
  });

  it('reads the same in both wallets', async () => {
    await mount(calls(), { duress: false });
    const first = screenTexts();
    await screen.unmount();
    await mount(calls(), { duress: true });
    expect(screenTexts()).toEqual(first);
  });
});
