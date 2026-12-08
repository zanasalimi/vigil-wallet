import { createWalletConnectGateway } from './gateway';

describe('WalletConnect gateway', () => {
  it('reports relay_unreachable until a manager is attached', async () => {
    const gateway = createWalletConnectGateway();
    expect(await gateway.pair('wc:x')).toEqual({ ok: false, code: 'relay_unreachable' });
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
    expect(await gateway.pair('wc:x')).toEqual({ ok: false, code: 'relay_unreachable' });
  });
});
