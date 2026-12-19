import { walletIdOf } from '../../test/fakes/wallets';
import { createWalletConnectGateway, type SessionControl } from './gateway';
import type { SessionSummary } from './manager';

const session: SessionSummary = {
  topic: 'a',
  domain: 'app.example.org',
  account: '0x0000000000000000000000000000000000000001',
  walletId: null,
  verified: false,
  chains: [11155111],
  connectedAt: 1,
  lastUsedAt: 2,
};

function fakeControl() {
  const disconnect = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
  const disconnectAll = jest.fn(() => Promise.resolve());
  const listeners = new Set<() => void>();
  const control: SessionControl = {
    sessions: () => [session],
    disconnect,
    disconnectAll,
    onSessionsChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const change = () => {
    listeners.forEach((listener) => {
      listener();
    });
  };
  return { control, disconnect, disconnectAll, change };
}
const pairAndWait = () => Promise.resolve({ ok: true } as const);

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
    const pairAndWait = jest.fn(() => Promise.resolve({ ok: true } as const));
    const gateway = createWalletConnectGateway();
    gateway.attach({ pairAndWait });
    gateway.attach(null);
    expect(await gateway.pair('wc:x')).toEqual({ ok: false, code: 'not_started' });
    expect(pairAndWait).not.toHaveBeenCalled();
  });

  it('answers not_started at once after a detach instead of holding the link past the lock', async () => {
    const gateway = createWalletConnectGateway();
    gateway.attach(null);
    const pairAndWait = jest.fn(() => Promise.resolve({ ok: true } as const));
    const answer = await gateway.pair('wc:late');
    gateway.attach({ pairAndWait });
    expect(answer).toEqual({ ok: false, code: 'not_started' });
    expect(pairAndWait).not.toHaveBeenCalled();
  });

  it('holds a pairing again once a new manager has been attached and detached before the next start', async () => {
    const gateway = createWalletConnectGateway();
    gateway.attach(null);
    const pairAndWait = jest.fn(() => Promise.resolve({ ok: true } as const));
    gateway.attach({ pairAndWait });
    expect(await gateway.pair('wc:x')).toEqual({ ok: true });
  });

  describe('connected apps', () => {
    it('shows nothing while no manager is attached, and refuses to pretend a disconnect worked', async () => {
      const gateway = createWalletConnectGateway();
      expect(gateway.sessions()).toEqual([]);
      await expect(gateway.disconnect('a')).rejects.toThrow('WalletConnect is not running');
      await expect(gateway.disconnectAll()).rejects.toThrow('WalletConnect is not running');
    });

    it('reads and changes sessions through the attached manager', async () => {
      const gateway = createWalletConnectGateway();
      const { control, disconnect, disconnectAll } = fakeControl();
      gateway.attach({ pairAndWait, control });
      expect(gateway.sessions()).toEqual([session]);
      await gateway.disconnect('a');
      await gateway.disconnectAll();
      expect(disconnect).toHaveBeenCalledWith('a');
      expect(disconnectAll).toHaveBeenCalledTimes(1);
    });

    it('forgets the sessions on detach', () => {
      const gateway = createWalletConnectGateway();
      gateway.attach({ pairAndWait, control: fakeControl().control });
      gateway.attach(null);
      expect(gateway.sessions()).toEqual([]);
    });

    it('tells subscribers about changes, attach and detach, and stops after unsubscribe', () => {
      const gateway = createWalletConnectGateway();
      const listener = jest.fn();
      const unsubscribe = gateway.subscribe(listener);
      const { control, change } = fakeControl();
      gateway.attach({ pairAndWait, control });
      expect(listener).toHaveBeenCalledTimes(1);
      change();
      expect(listener).toHaveBeenCalledTimes(2);
      gateway.attach(null);
      expect(listener).toHaveBeenCalledTimes(3);
      change();
      expect(listener).toHaveBeenCalledTimes(3);
      unsubscribe();
      gateway.attach({ pairAndWait, control });
      expect(listener).toHaveBeenCalledTimes(3);
    });
  });
});

describe('WalletConnect gateway request waiting', () => {
  it('is not ready and has nothing waiting until a manager is attached', () => {
    const gateway = createWalletConnectGateway();
    expect(gateway.ready()).toBe(false);
    expect(gateway.waiting()).toEqual([]);
    gateway.declineRequest('a', 1);
  });

  it('reads the waiting requests from the attached manager and passes a decline to it', () => {
    const gateway = createWalletConnectGateway();
    const waiting = [{ topic: 'a', id: 3, domain: 'app.example.org', startedAtMs: 5 }];
    const declineRequest = jest.fn();
    gateway.attach({
      pairAndWait,
      control: { ...fakeControl().control, waiting: () => waiting, declineRequest },
    });
    expect(gateway.ready()).toBe(true);
    expect(gateway.waiting()).toEqual(waiting);
    gateway.declineRequest('a', 3);
    expect(declineRequest).toHaveBeenCalledWith('a', 3);
  });

  it('passes a retry of the pending read to the attached manager, and ignores it when none is attached', () => {
    const gateway = createWalletConnectGateway();
    gateway.retryRead('a', 3);
    const retryRead = jest.fn();
    gateway.attach({ pairAndWait, control: { ...fakeControl().control, retryRead } });
    gateway.retryRead('a', 3);
    expect(retryRead).toHaveBeenCalledWith('a', 3);
  });

  it('ends the sessions of a wallet through the manager, and does nothing while locked', async () => {
    const gateway = createWalletConnectGateway();
    await expect(gateway.endSessionsFor(walletIdOf(1))).resolves.toBeUndefined();
    const { control } = fakeControl();
    const endSessionsFor = jest.fn(() => Promise.resolve());
    gateway.attach({ pairAndWait, control: { ...control, endSessionsFor } });
    await gateway.endSessionsFor(walletIdOf(1));
    expect(endSessionsFor).toHaveBeenCalledWith(walletIdOf(1));
  });
});
