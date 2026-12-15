import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { screenTexts } from '../../test/fakes/screenText';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { secondWalletCopy } from '../copy/settings';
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
  await render(
    <WalletProvider services={services}>
      <SecondWalletScreen onBack={jest.fn()} />
    </WalletProvider>,
  );
  return { vault, services };
}

describe('SecondWalletScreen', () => {
  it('shows the locally derived address with the words around it', async () => {
    const { vault } = await mount();
    expect(await screen.findByTestId('second-wallet-address')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: secondWalletCopy.title })).toBeOnTheScreen();
    expect(screen.getByText(secondWalletCopy.body)).toBeOnTheScreen();
    expect(screen.getByText(secondWalletCopy.guidance)).toBeOnTheScreen();
    expect(screen.getByText(secondWalletCopy.warning)).toBeOnTheScreen();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('asks for the first account only and makes no network request', async () => {
    const decoyAddress = jest.fn(() => Promise.resolve(address));
    await mount(decoyAddress);
    await screen.findByTestId('second-wallet-address');
    expect(decoyAddress).toHaveBeenCalledTimes(1);
    expect(decoyAddress).toHaveBeenCalledWith(0);
  });

  it('copies the address', async () => {
    const { services } = await mount();
    await screen.findByTestId('second-wallet-address');
    await fireEvent.press(screen.getByText(secondWalletCopy.copy));
    await act(async () => {
      await Promise.resolve();
    });
    expect(services.copied).toEqual([address]);
    expect(screen.getByText(secondWalletCopy.copied)).toBeOnTheScreen();
  });

  it('shows the QR code only on request', async () => {
    await mount();
    await screen.findByTestId('second-wallet-address');
    expect(screen.queryByTestId('second-wallet-qr')).toBeNull();
    await fireEvent.press(screen.getByText(secondWalletCopy.showQr));
    expect(screen.getByTestId('second-wallet-qr')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(secondWalletCopy.hideQr));
    expect(screen.queryByTestId('second-wallet-qr')).toBeNull();
  });

  it('offers to try again when the native layer cannot derive it', async () => {
    const decoyAddress = jest
      .fn<Promise<string>, [number]>()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue(address);
    await mount(decoyAddress);
    expect(await screen.findByText(secondWalletCopy.unavailable)).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(secondWalletCopy.retry));
    expect(await screen.findByTestId('second-wallet-address')).toBeOnTheScreen();
  });

  it('reads the same in both wallets', async () => {
    await mount(undefined, false);
    await screen.findByTestId('second-wallet-address');
    const first = screenTexts();
    await screen.unmount();
    await mount(undefined, true);
    await screen.findByTestId('second-wallet-address');
    expect(screenTexts()).toEqual(first);
  });
});
