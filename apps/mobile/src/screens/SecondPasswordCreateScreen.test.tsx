import { act, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { secretFieldHarness } from '../../test/fakes/secretField';
import { testServices } from '../../test/fakes/services';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { secondPasswordCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import { SecondPasswordCreateScreen } from './SecondPasswordCreateScreen';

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

async function mount(vault: FakeVault = fakeVault(), duress = false) {
  const persona = createStore<PersonaData>({ ...emptyPersona, duressSet: duress });
  const onBack = jest.fn();
  const onSet = jest.fn();
  await render(
    <WalletProvider services={testServices({ vault, persona })}>
      <SecondPasswordCreateScreen onBack={onBack} onSet={onSet} />
    </WalletProvider>,
  );
  return { vault, persona, onBack, onSet };
}

async function accepted() {
  await act(async () => {
    secretFieldHarness.emit({ outcome: 'done' });
    await Promise.resolve();
  });
}

describe('SecondPasswordCreateScreen', () => {
  it('says what to pick and asks in the native pair field with the extra rule', async () => {
    await mount();
    expect(screen.getByRole('header', { name: secondPasswordCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(secondPasswordCopy.create.body)).toBeOnTheScreen();
    expect(secretFieldHarness.latest()).toMatchObject({
      purpose: 'second',
      submitLabel: 'set',
      repeat: true,
      different: true,
    });
    expect(screen.queryByText(/decoy|duress|fake/i)).toBeNull();
  });

  it('seals the second password once the field has staged and confirmed it', async () => {
    const { vault } = await mount();
    expect(vault.calls).not.toContain('setSecondPassword');
    await accepted();
    expect(vault.calls).toContain('setSecondPassword');
  });

  it('remembers it in the persona and moves on once it is set', async () => {
    const { onSet, persona } = await mount();
    await accepted();
    expect(persona.get().duressSet).toBe(true);
    expect(onSet).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the native prompt is cancelled', async () => {
    const vault = fakeVault();
    vault.results.duress = 'cancelled';
    const { onSet } = await mount(vault);
    await accepted();
    expect(onSet).not.toHaveBeenCalled();
    expect(screen.queryByText(secondPasswordCopy.failed)).toBeNull();
  });

  it('says it could not finish, once, when the seal fails', async () => {
    const vault = fakeVault();
    vault.results.duress = 'failed';
    const { onSet } = await mount(vault);
    await accepted();
    expect(onSet).not.toHaveBeenCalled();
    expect(screen.getByText(secondPasswordCopy.failed)).toBeOnTheScreen();
  });

  it.each(['weak', 'different_required', 'mismatch', 'wrong'] as const)(
    'leaves a %s answer to the field, which words it itself',
    async (outcome) => {
      const { vault, onSet } = await mount();
      await act(() => {
        secretFieldHarness.emit({ outcome });
      });
      expect(vault.calls).not.toContain('setSecondPassword');
      expect(onSet).not.toHaveBeenCalled();
      expect(screen.queryByText(secondPasswordCopy.failed)).toBeNull();
    },
  );

  it('says Securing your wallet after two seconds and offers Keep waiting after ten', async () => {
    const vault = fakeVault();
    vault.setSecondPassword = () => new Promise(() => undefined);
    await mount(vault);
    await accepted();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText(secondPasswordCopy.working)).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByText(secondPasswordCopy.keepWaiting)).toBeOnTheScreen();
  });

  it('keeps the screen out of screenshots', async () => {
    const { vault } = await mount();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('reads the same words with or without a second password already set', async () => {
    await mount(fakeVault(), false);
    const first = screenTexts();
    await screen.unmount();
    await mount(fakeVault(), true);
    expect(screenTexts()).toEqual(first);
  });
});
