import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';
import type { Address } from 'viem';

import type { PairedPeer, PairedState } from '../../modules/signer';
import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { WalletProvider } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { ReplaceScreen } from './ReplaceScreen';

const own: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const account: WalletAccount = { signer: { kind: 'derived', index: 0 }, address: own, name: 'M' };

const peer: PairedPeer = {
  role: 'main',
  own,
  peer: '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  peerLabel: 'Pixel 8',
  chainId: '84532',
  cooldownSecs: 86_400,
  expirationSecs: 604_800,
  createdAt: '1',
};
const successor: PairedPeer = {
  ...peer,
  peer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  peerLabel: 'Pixel 9',
};

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

function mount(vault: ReturnType<typeof fakeVault>) {
  return render(
    <WalletProvider services={testServices({ vault })}>
      <ReplaceScreen
        account={account}
        permission="granted"
        onRequestPermission={jest.fn()}
        renderCamera={() => <Text>camera</Text>}
        onClose={jest.fn()}
      />
    </WalletProvider>,
  );
}

const pairedWith = (state: PairedState) => fakeVault({ paired: state });

describe('replace screen', () => {
  it('blocks capture while it is open and releases it on leaving', async () => {
    const vault = pairedWith({ peer, vaults: [], successor });
    const view = await mount(vault);
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('pairs the new guardian first when none is paired beside the one in force', async () => {
    await mount(pairedWith({ peer, vaults: [] }));
    expect(screen.queryByTestId('replace-ready')).toBeNull();
    expect(screen.getByTestId('pair-failed')).toBeOnTheScreen();
  });

  it('names both phones once the new one is paired', async () => {
    await mount(pairedWith({ peer, vaults: [], successor }));
    expect(
      screen.getByText(copy.replaceGuardian.readyBody('Pixel 8', 'Pixel 9')),
    ).toBeOnTheScreen();
  });

  it('pairs a different new phone when the one paired is no longer at hand', async () => {
    await mount(pairedWith({ peer, vaults: [], successor }));
    await act(async () => {
      await fireEvent.press(screen.getByTestId('replace-pair-again'));
    });
    expect(screen.queryByTestId('replace-ready')).toBeNull();
    expect(screen.getByTestId('pair-failed')).toBeOnTheScreen();
  });

  it('ends in "unavailable" with no vault of this account, as on a decoy', async () => {
    const vault = pairedWith({ peer, vaults: [], successor });
    await mount(vault);
    await act(async () => {
      await fireEvent.press(screen.getByTestId('replace-start'));
    });
    expect(screen.getByText(copy.replaceGuardian.failure.unavailable)).toBeOnTheScreen();
    expect(vault.calls).not.toContain('pairRelease');
  });
});
