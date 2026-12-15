import { useEffect, type ComponentProps } from 'react';
import { Pressable } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { theme } from '../../theme';
import { WalletProvider } from '../../wallet/context';
import { createWalletConnectGateway, type WalletConnectGateway } from '../../walletconnect/gateway';
import type { CameraAccess } from '../../camera/useCameraAccess';
import { ScannerScreen } from './ScannerScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const to = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

function FakeCamera({
  onCode,
  torch,
  onReady,
  scanned,
}: {
  onCode: (data: string) => void;
  torch: boolean;
  onReady: () => void;
  scanned: string;
}) {
  useEffect(onReady, [onReady]);
  return (
    <Pressable
      testID="camera"
      accessibilityState={{ selected: torch }}
      onPress={() => {
        onCode(scanned);
      }}
    />
  );
}

async function show(
  permission: CameraAccess,
  scanned = to,
  walletConnect?: WalletConnectGateway,
  extra: Partial<ComponentProps<typeof ScannerScreen>> = {},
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
    renderCamera: (onCode: (data: string) => void, torch: boolean, onReady: () => void) => (
      <FakeCamera onCode={onCode} torch={torch} onReady={onReady} scanned={scanned} />
    ),
    ...extra,
  } satisfies ComponentProps<typeof ScannerScreen>;
  await render(
    <WalletProvider services={services}>
      <ScannerScreen {...props} />
    </WalletProvider>,
  );
  return { opened, props };
}

describe('ScannerScreen', () => {
  describe('permission', () => {
    it('asks before using the camera the first time', async () => {
      const { props } = await show('undetermined');
      expect(screen.getByText('Allow the camera to scan')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Allow camera'));
      expect(props.onRequestPermission).toHaveBeenCalledTimes(1);
    });

    it('asks again after a first refusal the system still allows asking about', async () => {
      const { props } = await show('denied-can-ask');
      await fireEvent.press(screen.getByText('Allow camera'));
      expect(props.onRequestPermission).toHaveBeenCalledTimes(1);
    });

    it('says to open settings once the system will not ask again, and offers paste', async () => {
      const { opened, props } = await show('denied-blocked');
      expect(screen.getByText('Camera is off for Vigil')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Open settings'));
      expect(opened).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByText('Paste instead'));
      expect(props.onPaste).toHaveBeenCalledTimes(1);
    });

    it('lets the user paste while the camera has not been allowed yet', async () => {
      const { props } = await show('undetermined');
      await fireEvent.press(screen.getByText('Paste instead'));
      expect(props.onPaste).toHaveBeenCalledTimes(1);
    });

    it('stays black until the system has answered', async () => {
      await show('undetermined', to, undefined, { ready: false });
      expect(screen.queryByText('Allow camera')).toBeNull();
      expect(screen.queryByText('Camera is off for Vigil')).toBeNull();
    });

    it('closes from the bar', async () => {
      const { props } = await show('denied-blocked');
      await fireEvent.press(screen.getByLabelText('Close'));
      expect(props.onBack).toHaveBeenCalledTimes(1);
    });
  });

  describe('camera', () => {
    it('frames the code at 240 and says what to do', async () => {
      await show('granted');
      expect(screen.getByTestId('scan-frame')).toHaveStyle({
        width: theme.size['scan-frame'],
        height: theme.size['scan-frame'],
      });
      expect(screen.getByText('Scan a code')).toBeOnTheScreen();
      expect(screen.getByText('Point the camera at a QR code.')).toBeOnTheScreen();
    });

    it('keeps Paste instead within reach', async () => {
      const { props } = await show('granted');
      await fireEvent.press(screen.getByText('Paste instead'));
      expect(props.onPaste).toHaveBeenCalledTimes(1);
    });

    it('turns the torch on and off', async () => {
      await show('granted');
      await fireEvent.press(screen.getByLabelText('Turn the torch on'));
      expect(screen.getByLabelText('Turn the torch off')).toBeOnTheScreen();
    });

    it('hides the torch toggle when the phone has no torch', async () => {
      await show('granted', to, undefined, { torchAvailable: false });
      expect(screen.queryByTestId('scan-torch')).toBeNull();
    });

    it('shows how far a code that spans several frames has been read', async () => {
      await show('granted', to, undefined, { progress: { done: 2, total: 5 } });
      expect(screen.getByText('Reading code, 2 of 5')).toBeOnTheScreen();
    });
  });

  describe('camera start', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    async function showStarting() {
      await show('granted', to, undefined, {
        renderCamera: () => <Pressable testID="camera" />,
      });
    }

    it('is plain black before 300 ms', async () => {
      await showStarting();
      expect(screen.getByTestId('scan-starting')).toBeOnTheScreen();
      expect(screen.queryByTestId('spinner', { includeHiddenElements: true })).toBeNull();
    });

    it('shows a spinner after 300 ms and words after 2 s', async () => {
      await showStarting();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(300);
      });
      expect(screen.getByTestId('spinner', { includeHiddenElements: true })).toBeOnTheScreen();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1700);
      });
      expect(screen.getByText('Starting the camera...')).toBeOnTheScreen();
    });

    it('still offers Paste instead after 10 s', async () => {
      await showStarting();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10000);
      });
      expect(screen.getByText('Paste instead')).toBeOnTheScreen();
    });
  });

  it('passes a usable code on', async () => {
    const { props } = await show('granted');
    await fireEvent.press(screen.getByTestId('camera'));
    expect(props.onResult).toHaveBeenCalledWith(expect.objectContaining({ kind: 'send' }));
  });

  it('shows why a code cannot be used and keeps scanning', async () => {
    const { props } = await show('granted', 'https://example.com');
    await fireEvent.press(screen.getByTestId('camera'));
    expect(screen.getByText("That code isn't one Vigil can use.")).toBeOnTheScreen();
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
