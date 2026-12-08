import { act, render } from '@testing-library/react-native';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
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
  const services = testServices({ walletConnect: { pair } });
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
});
