import type { ComponentProps } from 'react';
import { Pressable } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { WalletProvider } from '../../wallet/context';
import { createWalletConnectGateway, type WalletConnectGateway } from '../../walletconnect/gateway';
import { ScannerScreen, type CameraPermission } from './ScannerScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const to = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

async function show(
  permission: CameraPermission,
  scanned = to,
  walletConnect?: WalletConnectGateway,
) {
  const services = testServices(walletConnect === undefined ? {} : { walletConnect });
  const opened = jest.fn();
  services.platform.openSystemSettings = opened;
  const props = {
    permission,
    onRequestPermission: jest.fn(),
    onResult: jest.fn(),
    onPaired: jest.fn(),
    onPaste: jest.fn(),
    onBack: jest.fn(),
    renderCamera: (onCode: (data: string) => void) => (
      <Pressable
        testID="camera"
        onPress={() => {
          onCode(scanned);
        }}
      />
    ),
  } satisfies ComponentProps<typeof ScannerScreen>;
  await render(
    <WalletProvider services={services}>
      <ScannerScreen {...props} />
    </WalletProvider>,
  );
  return { opened, props };
}

describe('ScannerScreen', () => {
  it('asks before using the camera the first time', async () => {
    const { props } = await show('undetermined');
    await fireEvent.press(screen.getByText('Allow camera'));
    expect(props.onRequestPermission).toHaveBeenCalledTimes(1);
  });

  it('explains a denied permission and offers Settings or paste', async () => {
    const { opened, props } = await show('denied');
    expect(screen.getByText('Camera access is off')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Open Settings'));
    expect(opened).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('Paste instead'));
    expect(props.onPaste).toHaveBeenCalledTimes(1);
  });

  it('passes a usable code on', async () => {
    const { props } = await show('granted');
    await fireEvent.press(screen.getByTestId('camera'));
    expect(props.onResult).toHaveBeenCalledWith(expect.objectContaining({ kind: 'send' }));
  });

  it('shows why a code cannot be used and keeps scanning', async () => {
    const { props } = await show('granted', 'https://example.com');
    await fireEvent.press(screen.getByTestId('camera'));
    expect(
      screen.getByText("This code isn't an address, payment request or WalletConnect code."),
    ).toBeOnTheScreen();
    expect(props.onResult).not.toHaveBeenCalled();
  });

  describe('WalletConnect codes', () => {
    const uri = 'wc:abc@2?relay=x';

    it('hands the code to pairing and leaves the scanner once the dapp answers', async () => {
      const pair = jest.fn(() => Promise.resolve({ ok: true } as const));
      const { props } = await show('granted', uri, { ...createWalletConnectGateway(), pair });
      await fireEvent.press(screen.getByTestId('camera'));
      expect(pair).toHaveBeenCalledWith(uri);
      expect(props.onPaired).toHaveBeenCalledTimes(1);
      expect(props.onResult).not.toHaveBeenCalled();
    });

    it('shows why pairing failed and keeps scanning', async () => {
      const pair = jest.fn(() => Promise.resolve({ ok: false, code: 'dapp_no_response' } as const));
      const { props } = await show('granted', uri, { ...createWalletConnectGateway(), pair });
      await fireEvent.press(screen.getByTestId('camera'));
      expect(
        screen.getByText("The app didn't respond. Refresh its code and scan again."),
      ).toBeOnTheScreen();
      expect(props.onPaired).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('camera'));
      expect(pair).toHaveBeenCalledTimes(2);
    });

    it('pairs once while a pairing is still pending', async () => {
      const pair = jest.fn(() => new Promise<never>(() => undefined));
      await show('granted', uri, { ...createWalletConnectGateway(), pair });
      await fireEvent.press(screen.getByTestId('camera'));
      await fireEvent.press(screen.getByTestId('camera'));
      expect(pair).toHaveBeenCalledTimes(1);
    });

    it('reports relay_unreachable when the wallet locks before a WalletConnect client is running', async () => {
      const gateway = createWalletConnectGateway();
      await show('granted', uri, gateway);
      await fireEvent.press(screen.getByTestId('camera'));
      await act(() => {
        gateway.attach(null);
      });
      expect(
        screen.getByText("Can't reach WalletConnect right now. Try again in a minute."),
      ).toBeOnTheScreen();
    });
  });
});
