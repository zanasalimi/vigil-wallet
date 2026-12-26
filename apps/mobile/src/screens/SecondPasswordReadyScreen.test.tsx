import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler } from 'react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { secondPasswordCopy, secondWalletCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import type { PendingNativeCalls } from '../wallet/native';
import { SecondPasswordReadyScreen } from './SecondPasswordReadyScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));
jest.mock('../components/GuardianMark', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    GuardianMark: ({ mood, testID }: { mood: string; testID: string }) => (
      <View testID={testID} accessibilityValue={{ text: mood }} />
    ),
  };
});

const address = '0x52908400098527886E0F7030069857D2E4169EE7';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function mount(
  decoyAddress: PendingNativeCalls['decoyAddress'] = () => Promise.resolve(address),
  duress = false,
) {
  const vault = fakeVault();
  const services = testServices({
    vault,
    persona: createStore<PersonaData>({ ...emptyPersona, duressSet: duress }),
    native: { decoyAddress, verifyVault: null, guardianWords: null },
  });
  const onDone = jest.fn();
  await render(
    <WalletProvider services={services}>
      <SecondPasswordReadyScreen onDone={onDone} />
    </WalletProvider>,
  );
  return { vault, services, onDone };
}

describe('SecondPasswordReadyScreen', () => {
  it('says it is set, shows the new wallet address and offers Done', async () => {
    await mount();
    expect(screen.getByText(secondPasswordCopy.ready.title)).toBeOnTheScreen();
    expect(screen.getByText(secondPasswordCopy.ready.body)).toBeOnTheScreen();
    expect(await screen.findByTestId('address-card')).toBeOnTheScreen();
    expect(screen.getByText(secondWalletCopy.note)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: secondPasswordCopy.ready.done })).toBeOnTheScreen();
  });

  it('lets the guardian settle from idle to pleased after 260 ms', async () => {
    await mount();
    expect(screen.getByTestId('second-password-eyes')).toHaveAccessibilityValue({ text: 'idle' });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(260);
    });
    expect(screen.getByTestId('second-password-eyes')).toHaveAccessibilityValue({ text: 'ok' });
  });

  it('copies the address', async () => {
    const { services } = await mount();
    await screen.findByTestId('address-card');
    await fireEvent.press(screen.getByRole('button', { name: secondWalletCopy.copy }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(services.copied).toEqual([address]);
    expect(screen.getByText(secondWalletCopy.copied)).toBeOnTheScreen();
  });

  it('is finished by Done and by the Android back button, which returns to the list too', async () => {
    let backPressed: (() => boolean | null | undefined) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      backPressed = () => handler({} as never);
      return { remove: jest.fn() };
    });
    const { onDone } = await mount();
    await fireEvent.press(screen.getByRole('button', { name: secondPasswordCopy.ready.done }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(backPressed?.()).toBe(true);
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it('offers to try again when the address cannot be derived, and still lets the person finish', async () => {
    const decoyAddress = jest
      .fn<Promise<string>, [number]>()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue(address);
    const { onDone } = await mount(decoyAddress);
    expect(await screen.findByText(secondWalletCopy.unavailable)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(secondWalletCopy.retry));
    expect(await screen.findByTestId('address-card')).toBeOnTheScreen();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('keeps the screen out of screenshots', async () => {
    const { vault } = await mount();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('reads the same words in both wallets', async () => {
    await mount(undefined, false);
    await screen.findByTestId('address-card');
    const first = screenTexts();
    await screen.unmount();
    await mount(undefined, true);
    await screen.findByTestId('address-card');
    expect(screenTexts()).toEqual(first);
  });
});
