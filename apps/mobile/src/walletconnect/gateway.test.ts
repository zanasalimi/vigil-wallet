import { createWalletConnectGateway } from './gateway';

describe('WalletConnect gateway', () => {
  it('holds a pairing until a manager is attached, then pairs through it', async () => {
    const gateway = createWalletConnectGateway();
    const pairAndWait = jest.fn(() => Promise.resolve({ ok: true } as const));
    const pending = gateway.pair('wc:x');
    expect(pairAndWait).not.toHaveBeenCalled();
    gateway.attach({ pairAndWait });
    expect(await pending).toEqual({ ok: true });
    expect(pairAndWait).toHaveBeenCalledWith('wc:x');
  });

  it('answers a held pairing with not_started when the wallet locks before a manager comes', async () => {
    const gateway = createWalletConnectGateway();
    const pending = gateway.pair('wc:x');
    gateway.attach(null);
    expect(await pending).toEqual({ ok: false, code: 'not_started' });
  });

  it('does not hand a held pairing to a later manager once it was answered', async () => {
    const gateway = createWalletConnectGateway();
    const pending = gateway.pair('wc:x');
    gateway.attach(null);
    await pending;
    const pairAndWait = jest.fn(() => Promise.resolve({ ok: true } as const));
    gateway.attach({ pairAndWait });
    expect(pairAndWait).not.toHaveBeenCalled();
  });

  it('pairs through the attached manager and waits for the proposal', async () => {
    const gateway = createWalletConnectGateway();
    const pairAndWait = jest.fn(() => Promise.resolve({ ok: true } as const));
    gateway.attach({ pairAndWait });
    expect(await gateway.pair('wc:x')).toEqual({ ok: true });
    expect(pairAndWait).toHaveBeenCalledWith('wc:x');
  });

  it('forgets the manager on detach', async () => {
    const gateway = createWalletConnectGateway();
    gateway.attach({ pairAndWait: () => Promise.resolve({ ok: true }) });
    gateway.attach(null);
    const pending = gateway.pair('wc:x');
    gateway.attach(null);
    expect(await pending).toEqual({ ok: false, code: 'not_started' });
  });
});
