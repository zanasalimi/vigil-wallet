import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { secondPasswordCopy, secondWalletCopy } from '../copy/settings';
import { emptyPersona, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import { WalletProvider } from '../wallet/context';
import type { PendingNativeCalls } from '../wallet/native';
import { SecondWalletScreen } from './SecondWalletScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const address = '0x52908400098527886E0F7030069857D2E4169EE7';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

async function mount(
  decoyAddress: PendingNativeCalls['decoyAddress'] = () => Promise.resolve(address),
  duress = false,
  vault: FakeVault = fakeVault(),
) {
  const persona = createStore<PersonaData>({ ...emptyPersona, duressSet: duress });
  const services = testServices({
    vault,
    persona,
    native: { decoyAddress, verifyVault: null, guardianWords: null },
  });
  await render(
    <WalletProvider services={services}>
      <SecondWalletScreen onBack={jest.fn()} />
    </WalletProvider>,
  );
  return { vault, services, persona };
}

describe('SecondWalletScreen', () => {
  it('shows the locally derived address on a card with the words around it', async () => {
    const { vault } = await mount();
    expect(await screen.findByTestId('address-card')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: secondWalletCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(secondWalletCopy.body)).toBeOnTheScreen();
    expect(screen.getByText(secondWalletCopy.note)).toBeOnTheScreen();
    expect(screen.getByText('0x5290…9EE7')).toBeOnTheScreen();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('asks for the first account only and makes no network request', async () => {
    const decoyAddress = jest.fn(() => Promise.resolve(address));
    await mount(decoyAddress);
    await screen.findByTestId('address-card');
    expect(decoyAddress).toHaveBeenCalledTimes(1);
    expect(decoyAddress).toHaveBeenCalledWith(0);
  });

  it('copies the whole address and says so', async () => {
    const { services } = await mount();
    await screen.findByTestId('address-card');
    await fireEvent.press(screen.getByRole('button', { name: secondWalletCopy.copy }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(services.copied).toEqual([address]);
    expect(screen.getByText(secondWalletCopy.copied)).toBeOnTheScreen();
  });

  it('offers to try again when the native layer cannot derive it', async () => {
    const decoyAddress = jest
      .fn<Promise<string>, [number]>()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue(address);
    await mount(decoyAddress);
    expect(await screen.findByText(secondWalletCopy.unavailable)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(secondWalletCopy.retry));
    expect(await screen.findByTestId('address-card')).toBeOnTheScreen();
  });

  it('removes the second password after its own hold and says so', async () => {
    const { vault, persona } = await mount(undefined, true);
    await screen.findByTestId('address-card');
    await fireEvent.press(screen.getByText(secondPasswordCopy.remove));
    expect(screen.getByText(secondPasswordCopy.removeTitle)).toBeOnTheScreen();
    await fireEvent(screen.getByTestId('second-password-remove-confirm'), 'pressIn');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1300);
    });
    await fireEvent(screen.getByTestId('second-password-remove-confirm'), 'pressOut');
    expect(vault.calls).toContain('removeSecondPassword');
    expect(persona.get().duressSet).toBe(false);
    expect(screen.getByText(secondPasswordCopy.removed)).toBeOnTheScreen();
  });

  it('leaves the remove dialog with Cancel and changes nothing', async () => {
    const { vault } = await mount();
    await screen.findByTestId('address-card');
    await fireEvent.press(screen.getByText(secondPasswordCopy.remove));
    await fireEvent.press(screen.getByTestId('second-password-remove-cancel'));
    expect(vault.calls).not.toContain('removeSecondPassword');
  });

  it('says it could not finish when removing fails', async () => {
    const vault = fakeVault();
    vault.results.removeSecond = 'failed';
    await mount(undefined, true, vault);
    await screen.findByTestId('address-card');
    await fireEvent.press(screen.getByText(secondPasswordCopy.remove));
    await fireEvent(screen.getByTestId('second-password-remove-confirm'), 'pressIn');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1300);
    });
    await fireEvent(screen.getByTestId('second-password-remove-confirm'), 'pressOut');
    expect(screen.getByText(secondPasswordCopy.failed)).toBeOnTheScreen();
  });

  it('reads the same in both wallets', async () => {
    await mount(undefined, false);
    await screen.findByTestId('address-card');
    const first = screenTexts();
    await screen.unmount();
    await mount(undefined, true);
    await screen.findByTestId('address-card');
    expect(screenTexts()).toEqual(first);
  });
});
