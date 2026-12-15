import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { secretFieldHarness } from '../../test/fakes/secretField';
import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { secondPasswordCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { SecondPasswordSheet } from './SecondPasswordSheet';

jest.mock('react-native-safe-area-context', () => ({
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

async function mount(vault: FakeVault = fakeVault(), duress = false) {
  const persona = createStore<PersonaData>({ ...emptyPersona, duressSet: duress });
  const onClose = jest.fn();
  const onDone = jest.fn();
  await render(
    <WalletProvider services={testServices({ vault, persona })}>
      <SecondPasswordSheet visible onClose={onClose} onDone={onDone} />
    </WalletProvider>,
  );
  return { vault, persona, onClose, onDone };
}

async function hold(id: string) {
  await fireEvent(screen.getByTestId(id), 'pressIn');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1300);
  });
}

async function typed() {
  await act(() => {
    secretFieldHarness.state(false);
  });
}

describe('SecondPasswordSheet', () => {
  it('says what it does and warns in the same words every time', async () => {
    await mount();
    expect(screen.getByText(secondPasswordCopy.title)).toBeOnTheScreen();
    expect(screen.getByText(secondPasswordCopy.body)).toBeOnTheScreen();
    expect(screen.getByText(secondPasswordCopy.warning)).toBeOnTheScreen();
    expect(secretFieldHarness.latest().purpose).toBe('second');
    expect(screen.queryByText(/decoy|duress|fake/i)).toBeNull();
  });

  it('holds the set button until something is typed', async () => {
    const { vault } = await mount();
    await hold('second-password-hold');
    expect(vault.calls).not.toContain('setSecondPassword');
    await typed();
    await hold('second-password-hold');
    expect(vault.calls).toContain('setSecondPassword');
  });

  it('closes with the saved message once it is set, and remembers it in the persona', async () => {
    const { onClose, onDone, persona } = await mount();
    await typed();
    await hold('second-password-hold');
    expect(onDone).toHaveBeenCalledWith(secondPasswordCopy.saved);
    expect(onClose).toHaveBeenCalled();
    expect(persona.get().duressSet).toBe(true);
  });

  it('says nothing when the native prompt is cancelled', async () => {
    const vault = fakeVault();
    vault.results.duress = 'cancelled';
    const { onDone } = await mount(vault);
    await typed();
    await hold('second-password-hold');
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.queryByText(secondPasswordCopy.different)).toBeNull();
  });

  it('gives one wording for any clash and never names the other wallet', async () => {
    const vault = fakeVault();
    vault.results.duress = 'failed';
    await mount(vault);
    await typed();
    await hold('second-password-hold');
    expect(screen.getByText(secondPasswordCopy.different)).toBeOnTheScreen();
  });

  it.each([
    ['wrong', secondPasswordCopy.wrong],
    ['different_required', secondPasswordCopy.different],
    ['weak', secondPasswordCopy.different],
    ['mismatch', secondPasswordCopy.mismatch],
  ] as const)('shows %s from the field in words', async (outcome, words) => {
    await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome });
    });
    expect(screen.getByText(words)).toBeOnTheScreen();
  });

  it('removes it after its own hold and says so', async () => {
    const { vault, onDone, persona } = await mount(fakeVault(), true);
    await fireEvent.press(screen.getByText(secondPasswordCopy.remove));
    expect(screen.getByText(secondPasswordCopy.removeTitle)).toBeOnTheScreen();
    await hold('second-password-remove-confirm');
    expect(vault.calls).toContain('removeSecondPassword');
    expect(onDone).toHaveBeenCalledWith(secondPasswordCopy.removed);
    expect(persona.get().duressSet).toBe(false);
  });

  it('leaves the remove dialog with Cancel and changes nothing', async () => {
    const { vault } = await mount();
    await fireEvent.press(screen.getByText(secondPasswordCopy.remove));
    await fireEvent.press(screen.getByTestId('second-password-remove-cancel'));
    expect(vault.calls).not.toContain('removeSecondPassword');
  });

  it('says Securing your wallet after two seconds and offers Keep waiting after ten', async () => {
    const vault = fakeVault();
    vault.setSecondPassword = () => new Promise(() => undefined);
    await mount(vault);
    await typed();
    await hold('second-password-hold');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText(secondPasswordCopy.working)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(secondPasswordCopy.keepWaiting)).toBeOnTheScreen();
  });

  it('reads the same words with or without a second password already set', async () => {
    await mount(fakeVault(), false);
    const first = screenTexts();
    await screen.unmount();
    await mount(fakeVault(), true);
    expect(screenTexts()).toEqual(first);
  });
});
