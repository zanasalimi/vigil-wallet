import { useEffect, type ComponentProps } from 'react';
import { Dimensions, Platform, Pressable } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { theme } from '../../theme';
import { WalletProvider } from '../../wallet/context';
import { createWalletConnectGateway, type WalletConnectGateway } from '../../walletconnect/gateway';
import type { PhotoRead } from '../../camera/readPhoto';
import type { CameraAccess } from '../../camera/useCameraAccess';
import type { Contact } from '../../store/persona';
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

afterEach(() => {
  Platform.OS = 'ios';
});

async function show(
  permission: CameraAccess,
  scanned = to,
  walletConnect?: WalletConnectGateway,
  extra: Partial<ComponentProps<typeof ScannerScreen>> = {},
  contacts: readonly Contact[] = [],
) {
  const services = testServices(walletConnect === undefined ? {} : { walletConnect });
  const opened = jest.fn();
  const copied = jest.fn().mockResolvedValue(undefined);
  services.platform.openSystemSettings = opened;
  services.platform.copyText = copied;
  services.persona.set((data) => ({ ...data, contacts }));
  const props = {
    permission,
    onRequestPermission: jest.fn(),
    onResult: jest.fn(),
    onPaired: jest.fn(),
    onName: jest.fn(),
    onPickPhoto: jest.fn().mockResolvedValue({ kind: 'cancelled' }),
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
  return { opened, copied, props };
}

describe('ScannerScreen', () => {
  describe('permission', () => {
    it('explains the camera first, with Continue and Paste instead', async () => {
      const { props } = await show('undetermined');
      expect(screen.getByText('Scan codes with your camera')).toBeOnTheScreen();
      expect(
        screen.getByText(
          'Vigil only uses it to read QR codes. Nothing is recorded, and nothing leaves this phone.',
        ),
      ).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Continue'));
      expect(props.onRequestPermission).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByText('Paste instead'));
      expect(screen.getByPlaceholderText('Address, name or code')).toBeOnTheScreen();
    });

    it.each(['undetermined', 'denied-can-ask', 'denied-blocked'] as const)(
      'keeps a Close control on the %s page so the page is never a dead end',
      async (permission) => {
        const { props } = await show(permission);
        await fireEvent.press(screen.getByTestId('scan-close'));
        expect(props.onBack).toHaveBeenCalledTimes(1);
      },
    );

    it('asks again after a first refusal the system still allows asking about', async () => {
      const { props } = await show('denied-can-ask');
      await fireEvent.press(screen.getByText('Continue'));
      expect(props.onRequestPermission).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['ios', 'Settings → Vigil → Camera'],
      ['android', 'Settings → Apps → Vigil → Permissions'],
    ] as const)(
      'says where to turn the camera on for %s, opens settings and offers paste',
      async (os, path) => {
        Platform.OS = os;
        const { opened } = await show('denied-blocked');
        expect(screen.getByText('The camera is off for Vigil')).toBeOnTheScreen();
        expect(
          screen.getByText(`Turn it on in ${path} to scan codes. You can still paste an address.`),
        ).toBeOnTheScreen();
        await fireEvent.press(screen.getByText('Open Settings'));
        expect(opened).toHaveBeenCalledTimes(1);
        await fireEvent.press(screen.getByText('Paste instead'));
        expect(screen.getByPlaceholderText('Address, name or code')).toBeOnTheScreen();
      },
    );

    it('hangs the icon from the top, insets the actions and spaces the title as the kit does', async () => {
      await show('undetermined');
      expect(screen.getByTestId('scan-page')).toHaveStyle({
        paddingTop: 164,
        paddingHorizontal: theme.space['6'],
      });
      expect(screen.getByTestId('scan-page-title')).toHaveStyle({
        marginTop: theme.space['6'] + theme.space['1'],
        marginBottom: theme.space['8'] + theme.space['1'],
      });
    });

    it('crosses the camera out on the denied page and not on the first ask', async () => {
      await show('undetermined');
      expect(screen.queryByTestId('icon-plate-slash', { includeHiddenElements: true })).toBeNull();
      await screen.unmount();
      await show('denied-blocked');
      expect(
        screen.getByTestId('icon-plate-slash', { includeHiddenElements: true }),
      ).toBeOnTheScreen();
    });

    describe('on a short window', () => {
      beforeEach(() => {
        jest
          .spyOn(Dimensions, 'get')
          .mockReturnValue({ width: 360, height: 640, scale: 2, fontScale: 1 });
      });
      afterEach(() => {
        jest.restoreAllMocks();
      });

      it("hangs the icon 110 from the top, on the kit's smaller plate with a 20 gap", async () => {
        await show('undetermined');
        expect(screen.getByTestId('scan-page')).toHaveStyle({ paddingTop: 110 });
        expect(screen.getByTestId('scan-plate', { includeHiddenElements: true })).toHaveStyle({
          width: 96,
          height: 96,
          borderRadius: 32,
        });
        expect(screen.getByTestId('scan-page-title')).toHaveStyle({ marginTop: theme.space['5'] });
      });

      it('lifts the camera frame to 42 percent', async () => {
        await show('granted');
        expect(screen.getByTestId('scan-middle')).toHaveStyle({
          paddingBottom: 640 * (1 - 2 * 0.42),
        });
      });
    });

    it('stays black until the system has answered', async () => {
      await show('undetermined', to, undefined, { ready: false });
      expect(screen.queryByText('Continue')).toBeNull();
      expect(screen.queryByText('The camera is off for Vigil')).toBeNull();
    });
  });

  describe('camera', () => {
    it('frames the code at 240 with four corners and says what to do', async () => {
      await show('granted');
      expect(screen.getByTestId('scan-frame')).toHaveStyle({
        width: theme.size['scan-frame'],
        height: theme.size['scan-frame'],
      });
      expect(screen.getAllByTestId('scan-corner')).toHaveLength(4);
      expect(screen.getByText('Scan a code')).toBeOnTheScreen();
      expect(screen.getByText('Point at a QR code')).toBeOnTheScreen();
      expect(screen.getByText('Addresses, payment links and app connections')).toBeOnTheScreen();
    });

    it('sits the frame at 44 percent, the footer 34 up and two equal pills across', async () => {
      await show('granted');
      const window = Dimensions.get('window');
      expect(screen.getByTestId('scan-middle')).toHaveStyle({
        paddingBottom: window.height * 0.12,
      });
      expect(screen.getByTestId('scan-foot')).toHaveStyle({ paddingBottom: 34 });
      expect(screen.getByTestId('scan-paste')).toHaveStyle({ flex: 1 });
      expect(screen.getByTestId('scan-photos')).toHaveStyle({ flex: 1 });
    });

    it('closes from the bar', async () => {
      const { props } = await show('granted');
      await fireEvent.press(screen.getByLabelText('Close'));
      expect(props.onBack).toHaveBeenCalledTimes(1);
    });

    it('keeps Paste within reach', async () => {
      await show('granted');
      await fireEvent.press(screen.getByText('Paste'));
      expect(
        screen.getByText('Paste an address, a payment link or a WalletConnect code.'),
      ).toBeOnTheScreen();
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
      expect(screen.getByText('Reading part 2 of 5')).toBeOnTheScreen();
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

    it('still offers Paste after 10 s', async () => {
      await showStarting();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10000);
      });
      expect(screen.getByText('Paste')).toBeOnTheScreen();
    });
  });

  describe('address found', () => {
    it('shows an address nobody has sent to as new and sends only when asked', async () => {
      const { props } = await show('granted');
      await fireEvent.press(screen.getByTestId('camera'));
      expect(screen.getByText('Address found')).toBeOnTheScreen();
      expect(screen.getByText('Found an address')).toBeOnTheScreen();
      expect(screen.getByText('New address')).toBeOnTheScreen();
      expect(screen.getByText("0x5aAe…eAed · you've never sent here")).toBeOnTheScreen();
      expect(props.onResult).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText('Send here'));
      expect(props.onResult).toHaveBeenCalledWith(expect.objectContaining({ kind: 'send' }));
    });

    it('turns the corners green once an address is found', async () => {
      await show('granted');
      await fireEvent.press(screen.getByTestId('camera'));
      for (const corner of screen.getAllByTestId('scan-corner')) {
        expect(corner).toHaveStyle({ borderColor: theme.color.status.safe });
      }
    });

    it('names a contact and offers to send to them', async () => {
      const { props } = await show('granted', to, undefined, {}, [{ name: 'Sara', address: to }]);
      await fireEvent.press(screen.getByTestId('camera'));
      expect(screen.getByText('Sara')).toBeOnTheScreen();
      expect(screen.getByText('0x5aAe…eAed · in your address book')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Send to Sara'));
      expect(props.onResult).toHaveBeenCalledTimes(1);
    });

    it('copies the address and says so', async () => {
      const { copied } = await show('granted');
      await fireEvent.press(screen.getByTestId('camera'));
      await fireEvent.press(screen.getByText('Copy'));
      expect(copied).toHaveBeenCalledWith(to);
      expect(await screen.findByText('Copied')).toBeOnTheScreen();
    });

    it('goes back to looking when the sheet is closed', async () => {
      const { props } = await show('granted');
      await fireEvent.press(screen.getByTestId('camera'));
      await fireEvent.press(screen.getByTestId('sheet-close'));
      expect(props.onResult).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('camera'));
      expect(screen.getByText('Address found')).toBeOnTheScreen();
    });
  });

  it('says why a code cannot be used in the hint, turns the corners amber and keeps scanning', async () => {
    const { props } = await show('granted', 'https://example.com');
    await fireEvent.press(screen.getByTestId('camera'));
    expect(screen.getByText("That code isn't one Vigil can use")).toBeOnTheScreen();
    for (const corner of screen.getAllByTestId('scan-corner')) {
      expect(corner).toHaveStyle({ borderColor: theme.color.status.warning });
    }
    expect(props.onResult).not.toHaveBeenCalled();
  });

  describe('from photos', () => {
    it('reads the code in a chosen photo through the same check as the camera', async () => {
      await show('granted', to, undefined, {
        onPickPhoto: () => Promise.resolve({ kind: 'code', data: to }),
      });
      await fireEvent.press(screen.getByText('From photos'));
      expect(await screen.findByText('Address found')).toBeOnTheScreen();
    });

    it('refuses a photo code Vigil cannot use, as the camera does', async () => {
      await show('granted', to, undefined, {
        onPickPhoto: () => Promise.resolve({ kind: 'code', data: 'https://example.com' }),
      });
      await fireEvent.press(screen.getByText('From photos'));
      expect(await screen.findByText("That code isn't one Vigil can use")).toBeOnTheScreen();
      expect(screen.queryByText('Address found')).toBeNull();
    });

    it('says so when the photo has no code, and stays on the camera', async () => {
      await show('granted', to, undefined, {
        onPickPhoto: () => Promise.resolve({ kind: 'none' }),
      });
      await fireEvent.press(screen.getByText('From photos'));
      expect(await screen.findByText('No QR code found in that photo')).toBeOnTheScreen();
    });

    it('says it is reading while the photo is open, and does nothing when none is chosen', async () => {
      let finish: (read: PhotoRead) => void = () => undefined;
      await show('granted', to, undefined, {
        onPickPhoto: () =>
          new Promise<PhotoRead>((resolve) => {
            finish = resolve;
          }),
      });
      await fireEvent.press(screen.getByText('From photos'));
      expect(screen.getByText('Reading the photo…')).toBeOnTheScreen();
      await act(() => {
        finish({ kind: 'cancelled' });
      });
      expect(screen.getByText('Point at a QR code')).toBeOnTheScreen();
    });
  });

  describe('paste page', () => {
    async function openPaste() {
      const shown = await show('granted');
      await fireEvent.press(screen.getByText('Paste'));
      return shown;
    }

    it('keeps Continue off until the text is a code or a name', async () => {
      await openPaste();
      const input = screen.getByPlaceholderText('Address, name or code');
      await fireEvent.changeText(input, 'hello there');
      expect(screen.getByText("That's not an address or a name")).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('paste-continue'));
      expect(screen.queryByText('Address found')).toBeNull();
    });

    it('opens the Address found sheet for a pasted address', async () => {
      const { props } = await openPaste();
      await fireEvent.changeText(screen.getByPlaceholderText('Address, name or code'), to);
      await fireEvent.press(screen.getByTestId('paste-continue'));
      expect(screen.getByText('Address found')).toBeOnTheScreen();
      await fireEvent.press(screen.getByText('Send here'));
      expect(props.onResult).toHaveBeenCalledWith(expect.objectContaining({ kind: 'send' }));
    });

    it('hands a typed name to the send flow, which looks it up', async () => {
      const { props } = await openPaste();
      await fireEvent.changeText(screen.getByPlaceholderText('Address, name or code'), 'sara.eth');
      await fireEvent.press(screen.getByTestId('paste-continue'));
      expect(props.onName).toHaveBeenCalledWith('sara.eth');
    });

    it('sets the helper line in a field-high slot under the field, inset 6', async () => {
      await openPaste();
      expect(screen.getByTestId('paste-meta')).toHaveStyle({
        minHeight: theme.size['field-min'],
        paddingHorizontal: theme.space['1.5'],
      });
      expect(screen.getByTestId('paste-sub')).toHaveStyle({
        marginHorizontal: theme.space['1'],
      });
    });

    it('goes back to the camera', async () => {
      await openPaste();
      await fireEvent.press(screen.getByLabelText('Back'));
      expect(screen.getByTestId('camera')).toBeOnTheScreen();
    });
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
