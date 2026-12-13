import { act, render } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { WalletProvider } from '../wallet/context';
import { createTapInbox } from './tapInbox';
import { useTapRouting } from './useTapRouting';

function Probe({
  inbox,
  navigate,
}: {
  inbox: ReturnType<typeof createTapInbox>;
  navigate: (route: string) => void;
}) {
  useTapRouting(inbox, navigate);
  return null;
}

async function mount(mode: 'wallet' | 'guardian', inbox: ReturnType<typeof createTapInbox>) {
  const services = testServices({ vault: fakeVault({ mode }) });
  const flags = jest.spyOn(services.backend, 'flags');
  const navigate = jest.fn();
  const view = await render(
    <WalletProvider services={services}>
      <Probe inbox={inbox} navigate={navigate} />
    </WalletProvider>,
  );
  return { navigate, flags, view };
}

describe('useTapRouting', () => {
  it('opens alerts on a wallet phone for a tap that waited through the lock screen', async () => {
    const inbox = createTapInbox();
    inbox.put();
    const { navigate } = await mount('wallet', inbox);
    await act(() => undefined);
    expect(navigate).toHaveBeenCalledWith('/alerts');
    expect(inbox.take()).toBe(false);
  });

  it('opens the guardian home on a guardian phone', async () => {
    const inbox = createTapInbox();
    inbox.put();
    const { navigate } = await mount('guardian', inbox);
    await act(() => undefined);
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('routes a tap that arrives while the wallet is open, and checks the feed', async () => {
    const inbox = createTapInbox();
    const { navigate, flags } = await mount('wallet', inbox);
    expect(navigate).not.toHaveBeenCalled();
    await act(() => {
      inbox.put();
    });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(flags).toHaveBeenCalled();
  });

  it('does nothing without a tap', async () => {
    const { navigate, flags } = await mount('wallet', createTapInbox());
    await act(() => undefined);
    expect(navigate).not.toHaveBeenCalled();
    expect(flags).not.toHaveBeenCalled();
  });

  it('stops listening when it unmounts', async () => {
    const inbox = createTapInbox();
    const { navigate, view } = await mount('wallet', inbox);
    await view.unmount();
    inbox.put();
    expect(navigate).not.toHaveBeenCalled();
  });
});
