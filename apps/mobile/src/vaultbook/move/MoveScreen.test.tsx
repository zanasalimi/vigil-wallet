import { fireEvent, render, screen } from '@testing-library/react-native';

import { testServices } from '../../../test/fakes/services';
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
  it('offers Try again when the vaults could not be read, instead of waiting for ever', async () => {
    const snapshot = jest.fn().mockResolvedValue({ ok: false, reason: 'offline' });
    await setup({ snapshot });
    await fireEvent.press(await screen.findByText('Try again'));
    expect(snapshot).toHaveBeenCalledTimes(2);
  });
});
