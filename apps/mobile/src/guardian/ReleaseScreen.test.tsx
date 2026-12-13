import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';
import type { Address } from 'viem';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { WalletProvider } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { GuardianReleaseScreen } from './ReleaseScreen';

const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const account: WalletAccount = { signer: { kind: 'derived', index: 0 }, address: own, name: 'G' };

let feed: (data: string) => void = () => undefined;

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

function mount(vault: ReturnType<typeof fakeVault>, onClose = jest.fn()) {
  return render(
    <WalletProvider services={testServices({ vault })}>
      <GuardianReleaseScreen
        account={account}
        permission="granted"
        onRequestPermission={jest.fn()}
        renderCamera={(onCode) => {
          feed = onCode;
          return <Text>camera</Text>;
        }}
        onClose={onClose}
      />
    </WalletProvider>,
  );
}

describe('guardian release screen', () => {
  it('blocks capture while it is open and releases it on leaving', async () => {
    const vault = fakeVault({ mode: 'guardian' });
    const view = await mount(vault);
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('refuses a request on a phone with no pairing, as it would on a decoy', async () => {
    const vault = fakeVault({ mode: 'guardian', paired: { peer: null, vaults: [] } });
    await mount(vault);
    await act(() => {
      feed('vgp1:1/1:AAAA');
    });
    expect(screen.getByText(copy.release.failure.unavailable)).toBeOnTheScreen();
    expect(vault.calls).not.toContain('pairReleaseRead');
  });
});
