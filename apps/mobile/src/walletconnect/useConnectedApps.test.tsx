import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { createWalletConnectGateway } from './gateway';
import { useConnectedApps } from './useConnectedApps';

function Probe() {
  const data = useConnectedApps();
  return <Text testID="status">{data.status}</Text>;
}

describe('useConnectedApps status', () => {
  it('is loading until the manager is attached, then ready', async () => {
    const gateway = createWalletConnectGateway();
    const services = { ...testServices(), walletConnect: gateway };
    await render(
      <WalletProvider services={services}>
        <Probe />
      </WalletProvider>,
    );
    expect(screen.getByTestId('status')).toHaveTextContent('loading');
    await act(async () => {
      gateway.attach({
        pairAndWait: () => Promise.resolve({ ok: true }),
        control: {
          sessions: () => [],
          disconnect: () => Promise.resolve(),
          disconnectAll: () => Promise.resolve(),
          onSessionsChanged: () => () => undefined,
        },
      });
      await Promise.resolve();
    });
    expect(screen.getByTestId('status')).toHaveTextContent('ready');
  });

  it('is an error when the sessions cannot be read', async () => {
    const gateway = createWalletConnectGateway();
    gateway.attach({
      pairAndWait: () => Promise.resolve({ ok: true }),
      control: {
        sessions: () => {
          throw new Error('storage unreadable');
        },
        disconnect: () => Promise.resolve(),
        disconnectAll: () => Promise.resolve(),
        onSessionsChanged: () => () => undefined,
      },
    });
    const services = { ...testServices(), walletConnect: gateway };
    await render(
      <WalletProvider services={services}>
        <Probe />
      </WalletProvider>,
    );
    expect(screen.getByTestId('status')).toHaveTextContent('error');
  });
});
