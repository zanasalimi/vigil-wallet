import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { Address } from 'viem';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { copy } from '../copy/copy';
import { emptyPersona, saveVault } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { HandoverScreen } from './HandoverScreen';
import type { VaultRecord } from './types';

const own: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const account: WalletAccount = { signer: { kind: 'derived', index: 0 }, address: own, name: 'M' };
const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe: '0x1111111111111111111111111111111111111111',
    delay: '0x2222222222222222222222222222222222222222',
    canceller: '0x3333333333333333333333333333333333333333',
    owner: own,
    guardian: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    cooldownSecs: 172_800,
    expirationSecs: 604_800,
  },
  guardianLabel: 'Pixel 9',
  createdBlock: 10n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: true,
  handoverPending: true,
};

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(() => {
  jest.restoreAllMocks();
});

async function mount(vault: ReturnType<typeof fakeVault>, onClose = jest.fn()) {
  const services = testServices({ vault });
  services.persona.set(saveVault(emptyPersona, record));
  const view = await render(
    <WalletProvider services={services}>
      <HandoverScreen account={account} onClose={onClose} />
    </WalletProvider>,
  );
  return { view, services, onClose };
}

describe('handover screen', () => {
  it('blocks capture while it is open', async () => {
    const vault = fakeVault({});
    const { view } = await mount(vault);
    await act(() => Promise.resolve());
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('shows the code the signer makes and clears the pending flag on confirm', async () => {
    const vault = fakeVault({ move: { status: 'ok', parts: ['vgp1:1/1:MOVE'] } });
    const { services, onClose } = await mount(vault);
    expect(await screen.findByTestId('frame-qr')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('handover-confirm'));
    expect(services.persona.get().vaults[0]?.handoverPending).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says the code could not be made and keeps the flag', async () => {
    const vault = fakeVault({});
    const { services } = await mount(vault);
    expect(await screen.findByText(copy.replaceGuardian.handoverUnavailable)).toBeOnTheScreen();
    expect(services.persona.get().vaults[0]?.handoverPending).toBe(true);
  });
});
