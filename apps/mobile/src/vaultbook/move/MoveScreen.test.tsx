import { fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
import { fakeVault } from '../../../test/fakes/vault';
import { fakeVaultsService } from '../../../test/fakes/vaultsService';
import { WalletProvider } from '../../wallet/context';
import { VaultsProvider } from '../context';
import type { VaultsService } from '../service';
import { MoveScreen } from './MoveScreen';

async function setup(service: Partial<VaultsService>) {
  await render(
    <WalletProvider services={testServices()}>
      <VaultsProvider service={fakeVaultsService(service)}>
        <MoveScreen vaultId="a" onBack={jest.fn()} />
      </VaultsProvider>
    </WalletProvider>,
  );
}

describe('MoveScreen', () => {
  it('keeps the screen out of captures while the code is shown', async () => {
    const vault = fakeVault();
    const view = await render(
      <WalletProvider services={testServices({ vault })}>
        <VaultsProvider service={fakeVaultsService({})}>
          <MoveScreen vaultId="a" onBack={jest.fn()} />
        </VaultsProvider>
      </WalletProvider>,
    );
    expect(vault.calls).toContain('setScreenSecure:true');
    await view.unmount();
    expect(vault.calls).toContain('setScreenSecure:false');
  });

  it('offers Try again when the vaults could not be read, instead of waiting for ever', async () => {
    const snapshot = jest.fn().mockResolvedValue({ ok: false, reason: 'offline' });
    await setup({ snapshot });
    await fireEvent.press(await screen.findByText('Try again'));
    expect(snapshot).toHaveBeenCalledTimes(2);
  });
});
