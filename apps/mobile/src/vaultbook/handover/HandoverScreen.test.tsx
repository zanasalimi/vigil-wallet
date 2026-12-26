import { render, screen } from '@testing-library/react-native';

import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { fakeVault } from '../../../test/fakes/vault';
import { testServices } from '../../../test/fakes/services';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { HandoverScreen } from './HandoverScreen';

function setup(handoverCode: VaultsService['handoverCode']) {
  const vault = fakeVault();
  const services = testServices({ vault });
  const service = fakeVaultsService({ handoverCode });
  const ui = (
    <WalletProvider services={services}>
      <VaultsProvider service={service}>
        <HandoverScreen vaultId="aa" onShare={jest.fn()} onClose={jest.fn()} />
      </VaultsProvider>
    </WalletProvider>
  );
  return { vault, services, ui };
}

describe('HandoverScreen', () => {
  it('locked: blocks screenshots while shown and lifts the block on leaving', async () => {
    const { vault, ui } = setup(() =>
      Promise.resolve({
        ok: true,
        value: { parts: ['vgp1:1/1:AAAA'], expiresAt: 2_000_000_000 },
      }),
    );
    const view = await render(ui);
    expect(await screen.findByTestId('handover-qr')).toBeOnTheScreen();
    expect(vault.calls).toEqual(['setScreenSecure:true']);
    await view.unmount();
    expect(vault.calls).toEqual(['setScreenSecure:true', 'setScreenSecure:false']);
  });

  it('shows the error when the code cannot be made', async () => {
    const { ui } = setup(() => Promise.resolve({ ok: false, reason: 'unavailable' }));
    await render(ui);
    expect(await screen.findByTestId('handover-error')).toBeOnTheScreen();
  });
});
