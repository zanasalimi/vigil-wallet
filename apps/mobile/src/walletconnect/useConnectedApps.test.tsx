import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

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

describe('useConnectedApps disconnectAll', () => {
  function AllProbe({ topics }: { topics: readonly string[] }) {
    const data = useConnectedApps();
    return (
      <>
        <Pressable
          testID="all"
          onPress={() => {
            data.disconnectAll(topics);
          }}
        />
        <Text testID="failure">{data.failure ?? 'none'}</Text>
      </>
    );
  }

  async function mount(topics: readonly string[], failing: readonly string[] = []) {
    const gateway = createWalletConnectGateway();
    const disconnect = jest.fn((topic: string) =>
      failing.includes(topic) ? Promise.reject(new Error('relay down')) : Promise.resolve(),
    );
    gateway.attach({
      pairAndWait: () => Promise.resolve({ ok: true }),
      control: {
        sessions: () => [],
        disconnect,
        onSessionsChanged: () => () => undefined,
      },
    });
    const services = { ...testServices(), walletConnect: gateway };
    await render(
      <WalletProvider services={services}>
        <AllProbe topics={topics} />
      </WalletProvider>,
    );
    return disconnect;
  }

  it('ends only the sessions it is given', async () => {
    const disconnect = await mount(['a', 'c']);
    await fireEvent.press(screen.getByTestId('all'));
    expect(disconnect.mock.calls.map(([topic]) => topic)).toEqual(['a', 'c']);
    expect(screen.getByTestId('failure')).toHaveTextContent('none');
  });

  it('still ends the others when one cannot be reached, then says so', async () => {
    const disconnect = await mount(['a', 'b'], ['a']);
    await fireEvent.press(screen.getByTestId('all'));
    expect(disconnect).toHaveBeenCalledWith('b');
    expect(await screen.findByText(/Couldn't disconnect/)).toBeOnTheScreen();
  });
});
