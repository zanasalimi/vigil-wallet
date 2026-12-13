import { act, render } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { createWalletConnectGateway } from './gateway';
import { createLinkInbox } from './links';
import { usePairingLinks } from './usePairingLinks';

function Probe({
  inbox,
  onFailure,
}: {
  inbox: ReturnType<typeof createLinkInbox>;
  onFailure: (message: string) => void;
}) {
  usePairingLinks(inbox, onFailure);
  return null;
}

function mount(
  inbox: ReturnType<typeof createLinkInbox>,
  pair: jest.Mock,
  onFailure: (message: string) => void,
) {
  const services = testServices({ walletConnect: { ...createWalletConnectGateway(), pair } });
  return render(
    <WalletProvider services={services}>
      <Probe inbox={inbox} onFailure={onFailure} />
    </WalletProvider>,
  );
}

describe('usePairingLinks', () => {
  it('pairs a link that was waiting when the wallet unlocked', async () => {
    const inbox = createLinkInbox();
    inbox.put('wc:a');
    const pair = jest.fn(() => Promise.resolve({ ok: true as const }));
    await mount(inbox, pair, jest.fn());
    expect(pair).toHaveBeenCalledWith('wc:a');
    expect(inbox.take()).toBeNull();
  });

  it('pairs a link that arrives while the wallet is open', async () => {
    const inbox = createLinkInbox();
    const pair = jest.fn(() => Promise.resolve({ ok: true as const }));
    await mount(inbox, pair, jest.fn());
    await act(() => {
      inbox.put('wc:b');
    });
    expect(pair).toHaveBeenCalledWith('wc:b');
  });

  it('says why in plain words when the dapp could not be reached', async () => {
    const inbox = createLinkInbox();
    inbox.put('wc:a');
    const failure = jest.fn();
    await mount(
      inbox,
      jest.fn(() => Promise.resolve({ ok: false as const, code: 'dapp_no_response' as const })),
      failure,
    );
    expect(failure).toHaveBeenCalledWith(
      "The app didn't respond. Refresh its code and scan again.",
    );
  });

  it('does nothing when no link is waiting', async () => {
    const pair = jest.fn();
    await mount(createLinkInbox(), pair, jest.fn());
    expect(pair).not.toHaveBeenCalled();
  });

  it('puts a pairing back when it never reached the client, for the next unlock', async () => {
    const inbox = createLinkInbox();
    inbox.put('wc:a');
    let finish: (value: { ok: false; code: 'not_started' }) => void = () => undefined;
    const pair = jest.fn(
      () =>
        new Promise<{ ok: false; code: 'not_started' }>((resolve) => {
          finish = resolve;
        }),
    );
    const failure = jest.fn();
    const view = await mount(inbox, pair, failure);
    await view.unmount();
    await act(() => {
      finish({ ok: false, code: 'not_started' });
    });
    expect(failure).not.toHaveBeenCalled();
    expect(inbox.take()?.uri).toBe('wc:a');
  });

  it('does not put a refused link back', async () => {
    const inbox = createLinkInbox();
    inbox.put('wc:bad');
    const failure = jest.fn();
    await mount(
      inbox,
      jest.fn(() => Promise.resolve({ ok: false as const, code: 'invalid_link' as const })),
      failure,
    );
    expect(failure).toHaveBeenCalled();
    expect(inbox.take()).toBeNull();
  });

  it('drops a link whose pairing began and was then cut short', async () => {
    const inbox = createLinkInbox();
    inbox.put('wc:a');
    let finish: (value: { ok: false; code: 'relay_unreachable' }) => void = () => undefined;
    const pair = jest.fn(
      () =>
        new Promise<{ ok: false; code: 'relay_unreachable' }>((resolve) => {
          finish = resolve;
        }),
    );
    const failure = jest.fn();
    const view = await mount(inbox, pair, failure);
    await view.unmount();
    await act(() => {
      finish({ ok: false, code: 'relay_unreachable' });
    });
    expect(failure).not.toHaveBeenCalled();
    expect(inbox.take()).toBeNull();
  });

  it('waits for the client to come up when the link was waiting at unlock', async () => {
    const inbox = createLinkInbox();
    inbox.put('wc:a');
    const gateway = createWalletConnectGateway();
    const failure = jest.fn();
    const services = testServices({ walletConnect: gateway });
    await render(
      <WalletProvider services={services}>
        <Probe inbox={inbox} onFailure={failure} />
      </WalletProvider>,
    );
    const pairAndWait = jest.fn(() => Promise.resolve({ ok: true } as const));
    await act(() => {
      gateway.attach({ pairAndWait });
    });
    expect(pairAndWait).toHaveBeenCalledWith('wc:a');
    expect(failure).not.toHaveBeenCalled();
  });

  it('keeps the link for the next unlock when the lock lands before the client exists', async () => {
    const inbox = createLinkInbox();
    inbox.put('wc:a');
    const gateway = createWalletConnectGateway();
    const failure = jest.fn();
    const services = testServices({ walletConnect: gateway });
    const view = await render(
      <WalletProvider services={services}>
        <Probe inbox={inbox} onFailure={failure} />
      </WalletProvider>,
    );
    await view.unmount();
    await act(() => {
      gateway.attach(null);
    });
    expect(failure).not.toHaveBeenCalled();
    expect(inbox.take()?.uri).toBe('wc:a');
  });
});
