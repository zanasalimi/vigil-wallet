import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';
import type { Address } from 'viem';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { WalletProvider } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { ReleaseScreen } from './ReleaseScreen';

const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const account: WalletAccount = { signer: { kind: 'derived', index: 0 }, address: own, name: 'M' };

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

function mount(vault: ReturnType<typeof fakeVault>) {
  return render(
    <WalletProvider services={testServices({ vault })}>
      <ReleaseScreen
        account={account}
        permission="granted"
        onRequestPermission={jest.fn()}
        renderCamera={() => <Text>camera</Text>}
        onClose={jest.fn()}
      />
    </WalletProvider>,
  );
}

describe('release screen', () => {
  it('blocks capture while it is open and releases it on leaving', async () => {
    const vault = fakeVault();
    const view = await mount(vault);
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('ends in "unavailable" with no vault on this phone, as on a decoy', async () => {
    const vault = fakeVault();
    await mount(vault);
    await fireEvent.changeText(
      screen.getByTestId('release-to'),
      '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    );
    await fireEvent.changeText(screen.getByTestId('release-amount'), '0.1');
    await act(async () => {
      await fireEvent.press(screen.getByTestId('release-start'));
    });
    expect(screen.getByText(copy.release.failure.unavailable)).toBeOnTheScreen();
    expect(vault.calls).not.toContain('pairRelease');
  });
});
