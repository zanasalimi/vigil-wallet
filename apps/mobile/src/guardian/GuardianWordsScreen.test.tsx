import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { guardianWordsCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { noPendingNative } from '../wallet/native';
import { GuardianWordsScreen } from './GuardianWordsScreen';
import type {
  GuardianWordsCalls,
  GuardianWordsCheckResult,
  GuardianWordsRevealResult,
} from './words';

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

const show = guardianWordsCopy.show;

function calls(
  reveal: () => Promise<GuardianWordsRevealResult> = () => Promise.resolve('checked'),
  check: () => Promise<GuardianWordsCheckResult> = () => Promise.resolve('checked'),
): GuardianWordsCalls {
  return {
    reveal: jest.fn(reveal),
    check: jest.fn(check),
    restore: jest.fn(() => Promise.resolve({ status: 'restored' as const })),
  };
}

async function mount(
  mode: 'show' | 'check',
  words: GuardianWordsCalls | null = calls(),
  duress = false,
) {
  const vault = fakeVault();
  const persona = createStore<PersonaData>({ ...emptyPersona, duressSet: duress });
  const services = testServices({
    vault,
    persona,
    native: { ...noPendingNative, guardianWords: words },
  });
  const onDone = jest.fn();
  const onBack = jest.fn();
  await render(
    <WalletProvider services={services}>
      <GuardianWordsScreen mode={mode} onDone={onDone} onBack={onBack} />
    </WalletProvider>,
  );
  return { vault, persona, services, onDone, onBack };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('GuardianWordsScreen show', () => {
  it('opens the native words at once and keeps the screen out of captures', async () => {
    const words = calls(() => new Promise(() => undefined));
    const { vault } = await mount('show', words);
    expect(words.reveal).toHaveBeenCalledTimes(1);
    expect(screen.getByText(guardianWordsCopy.chip)).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: show.title })).toBeOnTheScreen();
    expect(screen.getByText(show.body)).toBeOnTheScreen();
    expect(screen.getByText(guardianWordsCopy.vigilNever)).toBeOnTheScreen();
    expect(screen.getByText(guardianWordsCopy.notWallet)).toBeOnTheScreen();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('records the date when the check passes and offers Continue', async () => {
    const { persona, onDone, services } = await mount('show');
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(show.done)).toBeOnTheScreen();
    expect(persona.get().guardianWords).toEqual({ state: 'checked', atMs: services.nowMs() });
    await fireEvent.press(screen.getByText(show.continue));
    expect(onDone).toHaveBeenCalledWith('checked');
  });

  it('does not count words that were only looked at', async () => {
    const { persona } = await mount(
      'show',
      calls(() => Promise.resolve('done')),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(persona.get().guardianWords).toEqual({ state: 'none' });
    expect(screen.queryByText(show.done)).toBeNull();
    expect(screen.getByText(show.tryAgain)).toBeOnTheScreen();
  });

  it('goes back when the window is cancelled and records nothing', async () => {
    const { persona, onBack } = await mount(
      'show',
      calls(() => Promise.resolve('cancelled')),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(persona.get().guardianWords).toEqual({ state: 'none' });
  });

  it('says a failure in words and tries again on request', async () => {
    const words = calls();
    jest.mocked(words.reveal).mockResolvedValueOnce('failed');
    await mount('show', words);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(show.failed)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(show.tryAgain));
    await act(async () => {
      await Promise.resolve();
    });
    expect(words.reveal).toHaveBeenCalledTimes(2);
    expect(screen.getByText(show.done)).toBeOnTheScreen();
  });

  it('says what is happening after two seconds and offers Keep waiting after ten', async () => {
    await mount(
      'show',
      calls(() => new Promise(() => undefined)),
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText(show.working)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(show.keepWaiting)).toBeOnTheScreen();
  });

  it('says so plainly when this build has no guardian words window', async () => {
    await mount('show', null);
    expect(screen.getByText(show.unavailable)).toBeOnTheScreen();
    expect(screen.getByText(show.unavailableBody)).toBeOnTheScreen();
  });

  it('reads the same in both wallets', async () => {
    await mount(
      'show',
      calls(() => Promise.resolve('failed')),
      false,
    );
    await act(async () => {
      await Promise.resolve();
    });
    const first = screenTexts();
    await screen.unmount();
    await mount(
      'show',
      calls(() => Promise.resolve('failed')),
      true,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screenTexts()).toEqual(first);
  });
});

describe('GuardianWordsScreen check', () => {
  it('checks without showing the words', async () => {
    const words = calls();
    const { persona } = await mount('check', words);
    await act(async () => {
      await Promise.resolve();
    });
    expect(words.check).toHaveBeenCalledTimes(1);
    expect(words.reveal).not.toHaveBeenCalled();
    expect(screen.getByRole('header', { name: guardianWordsCopy.check.title })).toBeOnTheScreen();
    expect(persona.get().guardianWords.state).toBe('checked');
  });

  it('keeps the old date when a check fails', async () => {
    const words = calls(undefined, () => Promise.resolve('failed'));
    const { persona } = await mount('check', words);
    persona.set((data) => ({ ...data, guardianWords: { state: 'checked', atMs: 5 } }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(persona.get().guardianWords).toEqual({ state: 'checked', atMs: 5 });
    expect(screen.getByText(show.failed)).toBeOnTheScreen();
  });
});
