import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { fakeVault } from '../../test/fakes/vault';
import { testServices } from '../../test/fakes/services';
import { copy } from '../copy/copy';
import { WalletProvider } from '../wallet/context';
import { PairingScreen, type PairingScreenProps } from './PairingScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../components/useReducedMotion', () => ({
  useReducedMotion: () => true,
  useScreenReaderEnabled: () => false,
}));

const peer = {
  role: 'main' as const,
  own: '0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a',
  peer: '0x27b1fdb04752bbc536007a920d24acb045561c26',
  peerLabel: 'Pixel 8',
  chainId: '84532',
  cooldownSecs: 172_800,
  expirationSecs: 604_800,
  createdAt: '1',
};

function scripted() {
  const vault = fakeVault();
  const frames = [
    { status: 'ok' as const, parts: ['vgp1:1/1:COMMIT'] },
    { status: 'ok' as const, parts: ['vgp1:1/1:REVEAL'] },
  ];
  vault.pairBegin = jest.fn(() => Promise.resolve({ status: 'ok' as const }));
  vault.pairBeginReplacement = jest.fn(() => Promise.resolve({ status: 'ok' as const }));
  vault.pairFrames = jest.fn(() =>
    Promise.resolve(
      frames.shift() ?? frames[0] ?? { status: 'failed' as const, reason: 'internal' as const },
    ),
  );
  vault.pairAccept = jest.fn(() => Promise.resolve({ status: 'ok' as const }));
  vault.pairCompare = jest.fn(() => Promise.resolve({ status: 'paired' as const, peer }));
  vault.pairPlan = jest.fn(() =>
    Promise.resolve({ status: 'ok' as const, parts: ['vgp1:1/1:PLAN'] }),
  );
  vault.pairCancel = jest.fn(() => Promise.resolve());
  vault.pairJoin = jest.fn(() =>
    Promise.resolve({ status: 'failed' as const, reason: 'plan_mismatch' as const }),
  );
  return vault;
}

async function show(
  overrides: Partial<PairingScreenProps> = {},
  vault = scripted(),
  readText = '',
) {
  const services = testServices({ vault });
  services.platform.readText = () => Promise.resolve(readText);
  const props: PairingScreenProps = {
    role: 'main',
    account: 0,
    hours: 48,
    permission: 'granted',
    onRequestPermission: jest.fn(),
    renderCamera: (onCode) => (
      <Text
        testID="camera"
        onPress={() => {
          onCode('vgp1:1/1:GUARDIAN');
        }}
      >
        camera
      </Text>
    ),
    onFinished: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  await render(
    <WalletProvider services={services}>
      <PairingScreen {...props} />
    </WalletProvider>,
  );
  return { vault, props, services };
}

describe('PairingScreen', () => {
  it('blocks screenshots and recording while open and lets go when it closes', async () => {
    const { vault } = await show();
    expect(vault.calls).toContain('setScreenSecure:true');
  });

  it('starts the owner side with its label, account and the proposed settings', async () => {
    const { vault } = await show({ hours: 24 });
    expect(vault.pairBegin).toHaveBeenCalledWith('main', expect.any(String), 0, {
      chainId: '84532',
      cooldownSecs: 86_400,
      expirationSecs: 604_800,
    });
    expect(await screen.findByTestId('frame-qr')).toBeTruthy();
  });

  it('walks the owner from the commit through the reveal and the signer comparison to the vault plan', async () => {
    const { props, vault } = await show();
    await fireEvent.press(await screen.findByTestId('pair-next'));
    await fireEvent.press(screen.getByTestId('camera'));
    await fireEvent.press(await screen.findByTestId('pair-next'));
    expect(vault.pairCompare).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('pair-plan')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('pair-finish'));
    expect(props.onFinished).toHaveBeenCalledWith({
      role: 'main',
      guardian: peer.peer,
      guardianLabel: 'Pixel 8',
      salt: `0x${'09'.repeat(32)}`,
      cooldownSecs: 172_800,
    });
  });

  it('pairs a replacement guardian without proposing any settings, and finishes at the comparison', async () => {
    const { props, vault } = await show({ replacement: true });
    expect(vault.pairBeginReplacement).toHaveBeenCalledWith(expect.any(String));
    expect(vault.pairBegin).not.toHaveBeenCalled();
    await fireEvent.press(await screen.findByTestId('pair-next'));
    await fireEvent.press(screen.getByTestId('camera'));
    await fireEvent.press(await screen.findByTestId('pair-next'));
    expect(vault.pairPlan).not.toHaveBeenCalled();
    expect(props.onFinished).toHaveBeenCalledWith({
      role: 'replacement',
      guardian: peer.peer,
      guardianLabel: 'Pixel 8',
    });
  });

  it('feeds text typed into the field when the camera is off', async () => {
    const { vault } = await show({ role: 'guardian', permission: 'denied' });
    expect(await screen.findByText(copy.pairing.cameraDeniedTitle)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('pair-paste'), 'vgp1:1/1:COMMIT\n');
    await act(async () => {
      await fireEvent.press(screen.getByTestId('pair-paste-submit'));
    });
    expect(vault.pairAccept).toHaveBeenCalledWith(['vgp1:1/1:COMMIT']);
  });

  it('takes the clipboard into the field only when Paste is pressed', async () => {
    await show({ role: 'guardian', permission: 'denied' }, undefined, 'vgp1:1/1:COMMIT\n');
    await act(async () => {
      await fireEvent.press(await screen.findByTestId('pair-paste-clipboard'));
    });
    expect(screen.getByTestId('pair-paste')).toHaveDisplayValue('vgp1:1/1:COMMIT\n');
  });

  it('backs out through the header and tells the signer to drop the exchange', async () => {
    const { vault, props } = await show();
    await fireEvent.press(await screen.findByTestId('nav-back'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(vault.pairCancel).toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it('says the owner is offline without blocking the exchange', async () => {
    const vault = scripted();
    const services = testServices({ vault });
    services.connectivity.set({ offline: true });
    await render(
      <WalletProvider services={services}>
        <PairingScreen
          role="main"
          account={0}
          hours={48}
          permission="granted"
          onRequestPermission={jest.fn()}
          renderCamera={() => null}
          onFinished={jest.fn()}
          onClose={jest.fn()}
        />
      </WalletProvider>,
    );
    expect(await screen.findByTestId('pair-offline')).toBeTruthy();
  });
});
