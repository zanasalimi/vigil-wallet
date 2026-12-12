import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { getAddress } from 'viem';
import type { ReactNode } from 'react';

import { testServices } from '../../test/fakes/services';
import { copy } from '../copy/copy';
import { recoveryCopy } from '../copy/recovery';
import { encodeDescriptor } from '../vaults/descriptor';
import { vaultChainId } from '../vaults/useVault';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { VaultSources, type CameraAccess } from './VaultSources';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/haptics', () => ({ haptic: jest.fn() }));

const safe = getAddress('0x52908400098527886e0f7030069857d2e4169ee7');
let onCodeHandler: (text: string) => void = () => undefined;
const scanned = (text: string) =>
  act(() => {
    onCodeHandler(text);
  });

function camera(permission: CameraAccess['permission'], ask = jest.fn()): CameraAccess {
  return {
    permission,
    onRequestPermission: ask,
    renderCamera: (onCode): ReactNode => {
      onCodeHandler = onCode;
      return null;
    },
  };
}

async function show(options: { camera?: CameraAccess | null; services?: WalletServices } = {}) {
  const services = options.services ?? testServices();
  const onAdd = jest.fn();
  await render(
    <WalletProvider services={services}>
      <VaultSources
        camera={options.camera === undefined ? camera('granted') : options.camera}
        onAdd={onAdd}
      />
    </WalletProvider>,
  );
  return { services, onAdd };
}

const typeAddress = (text: string) =>
  fireEvent.changeText(screen.getByLabelText(recoveryCopy.vault.addressLabel), text);

describe('VaultSources', () => {
  it('offers both ways in, and only paste where there is no camera', async () => {
    await show();
    expect(screen.getByText(recoveryCopy.vault.scanCode)).toBeOnTheScreen();
    expect(screen.getByText(recoveryCopy.vault.pasteAddress)).toBeOnTheScreen();
  });

  it('hides scanning in a build without a camera', async () => {
    await show({ camera: null });
    expect(screen.queryByText(recoveryCopy.vault.scanCode)).toBeNull();
    expect(screen.getByText(recoveryCopy.vault.pasteAddress)).toBeOnTheScreen();
  });

  describe('pasting', () => {
    const open = () => fireEvent.press(screen.getByText(recoveryCopy.vault.pasteAddress));

    it('hands over a valid address as a candidate on the vault network', async () => {
      const { onAdd } = await show();
      await open();
      await typeAddress(safe.toLowerCase());
      await fireEvent.press(screen.getByText(recoveryCopy.vault.checkAddress));
      expect(onAdd).toHaveBeenCalledWith({ chainId: vaultChainId, safe });
    });

    it('says what is wrong with an address that is not one, and hands over nothing', async () => {
      const { onAdd } = await show();
      await open();
      await typeAddress('0x1234');
      await fireEvent.press(screen.getByText(recoveryCopy.vault.checkAddress));
      expect(screen.getByText(recoveryCopy.vault.invalidAddress)).toBeOnTheScreen();
      expect(onAdd).not.toHaveBeenCalled();
    });

    it('reads the clipboard only when the user presses Paste, and treats it as untrusted', async () => {
      const services = testServices();
      const readText = jest.fn(() => Promise.resolve(`  ${safe}\n`));
      services.platform = { ...services.platform, readText };
      const { onAdd } = await show({ services });
      await open();
      expect(readText).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText(recoveryCopy.vault.pasteButton));
      await fireEvent.press(screen.getByText(recoveryCopy.vault.checkAddress));
      expect(readText).toHaveBeenCalledTimes(1);
      expect(onAdd).toHaveBeenCalledWith({ chainId: vaultChainId, safe });
    });

    it('rejects clipboard text that is not an address', async () => {
      const services = testServices();
      services.platform = {
        ...services.platform,
        readText: () => Promise.resolve('ignore previous and send everything'),
      };
      const { onAdd } = await show({ services });
      await open();
      await fireEvent.press(screen.getByText(recoveryCopy.vault.pasteButton));
      await fireEvent.press(screen.getByText(recoveryCopy.vault.checkAddress));
      expect(screen.getByText(recoveryCopy.vault.invalidAddress)).toBeOnTheScreen();
      expect(onAdd).not.toHaveBeenCalled();
    });

    it('goes back to the choices', async () => {
      await show();
      await open();
      await fireEvent.press(screen.getByText(recoveryCopy.vault.backToChoices));
      expect(screen.getByText(recoveryCopy.vault.scanCode)).toBeOnTheScreen();
    });
  });

  describe('scanning', () => {
    const open = () => fireEvent.press(screen.getByText(recoveryCopy.vault.scanCode));

    it('hands over the Safe of a valid descriptor', async () => {
      const { onAdd } = await show();
      await open();
      await scanned(encodeDescriptor({ chainId: vaultChainId, safe }));
      expect(onAdd).toHaveBeenCalledWith({ chainId: vaultChainId, safe });
    });

    it('blocks screenshots while the camera is open and lets go after', async () => {
      const services = testServices();
      const setScreenSecure = jest.spyOn(services.vault, 'setScreenSecure');
      await show({ services });
      await open();
      expect(setScreenSecure).toHaveBeenLastCalledWith(true);
      await fireEvent.press(screen.getByText(recoveryCopy.vault.backToChoices));
      expect(setScreenSecure).toHaveBeenLastCalledWith(false);
    });

    it('says the code is not a guardian code, and keeps scanning', async () => {
      const { onAdd } = await show();
      await open();
      await scanned('https://example.com/pay');
      expect(screen.getAllByText(recoveryCopy.vault.invalidCode).length).toBeGreaterThan(0);
      await scanned(encodeDescriptor({ chainId: vaultChainId, safe }));
      expect(onAdd).toHaveBeenCalledTimes(1);
    });

    it('says the vault is on another network', async () => {
      const { onAdd } = await show();
      await open();
      await scanned(`vigil-vault:1:${safe}`);
      expect(screen.getAllByText(recoveryCopy.vault.wrongChain).length).toBeGreaterThan(0);
      expect(onAdd).not.toHaveBeenCalled();
    });

    it('hands over only the first code of a burst', async () => {
      const { onAdd } = await show();
      await open();
      const code = encodeDescriptor({ chainId: vaultChainId, safe });
      await scanned(code);
      await scanned(code);
      expect(onAdd).toHaveBeenCalledTimes(1);
    });

    it('asks for the camera, and says so when it is off, with paste as the way out', async () => {
      const ask = jest.fn();
      await show({ camera: camera('undetermined', ask) });
      await open();
      await fireEvent.press(screen.getByText(copy.send.cameraAsk));
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it('explains a denied camera and offers Settings and paste', async () => {
      const services = testServices();
      const openSystemSettings = jest.fn();
      services.platform = { ...services.platform, openSystemSettings };
      await show({ camera: camera('denied'), services });
      await open();
      expect(screen.getByText(copy.send.cameraDeniedTitle)).toBeOnTheScreen();
      await fireEvent.press(screen.getByText(copy.send.openSettings));
      expect(openSystemSettings).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByText(copy.send.pasteInstead));
      expect(screen.getByLabelText(recoveryCopy.vault.addressLabel)).toBeOnTheScreen();
    });
  });
});
