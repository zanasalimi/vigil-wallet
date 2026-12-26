import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { useVaultsService } from './context';
import { VaultsHost } from './VaultsHost';

function Reader() {
  const service = useVaultsService();
  return <Text>{service.selectedSegment()}</Text>;
}

describe('VaultsHost', () => {
  it('serves the unlocked wallet its own vault service', async () => {
    const services = testServices();
    services.persona.set((persona) => ({ ...persona, vaultSegment: 'guarded' }));
    await render(
      <WalletProvider services={services}>
        <VaultsHost>
          <Reader />
        </VaultsHost>
      </WalletProvider>,
    );
    expect(screen.getByText('guarded')).toBeOnTheScreen();
  });
});
