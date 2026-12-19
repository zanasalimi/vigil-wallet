import type { WalletId } from '../../modules/signer';
import type { SigningService } from '../signing/types';
import { PersonaStorage, type PersonaSection, type Scheduler } from './personaStorage';
import { PhishingList } from './phishing';
import {
  WalletConnectManager,
  type ActiveSession,
  type ManagerDeps,
  type ReviewResult,
  type WalletKitPort,
} from './manager';
import type { ProposalAssessment, ProposalInput } from './proposal';
import { SessionGoneError } from './errors';
import { walletIdOf } from '../../test/fakes/wallets';

import type { RpcResponse } from './requests';

const account = '0x52908400098527886E0F7030069857D2E4169EE7';
const uri =
  'wc:7f6e504bfad60b485450578e05678ed3e8e8c4751d3c6160be17160d63ec90f9@2?relay-protocol=irn&symKey=587d5484ce2a2a6ee3ba1962fdd7e8588e06200c46823bd18fbd67def96ad303';

const scheduler: Scheduler = {
  nowMs: () => 0,
  after: () => () => undefined,
};

class MemorySection implements PersonaSection {
  writes: Record<string, string>[] = [];
  constructor(private stored: Record<string, string> = {}) {}
  read() {
    return this.stored;
  }
  write(entries: Record<string, string>) {
    this.writes.push(entries);
    this.stored = entries;
    return Promise.resolve();
  }
}

class FakeKit implements WalletKitPort {
  handlers = new Map<string, (event: never) => void>();
  destroyed = false;
  paired: string[] = [];
  approved: { id: number; namespaces: unknown }[] = [];
  rejected: number[] = [];
  disconnected: string[] = [];
  responses: { topic: string; id: number; response: RpcResponse }[] = [];
  sessions: ActiveSession[] = [];
  pairError: Error | null = null;
  pending: { topic: string; id: number }[] = [];
  discarded: { topic: string; id: number }[] = [];
  reconnects = new Set<() => void>();

  constructor(readonly storage: PersonaStorage) {}

  on(event: 'proposal' | 'request' | 'ended', handler: (payload: never) => void): () => void {
    this.handlers.set(event, handler);
    return () => {
      this.handlers.delete(event);
    };
  }
  pair(value: string) {
    this.paired.push(value);
    return this.pairError === null ? Promise.resolve() : Promise.reject(this.pairError);
  }
  approveSession(input: { id: number; namespaces: unknown }) {
    this.approved.push(input);
    return Promise.resolve({ topic: 'topic-new', expiry: 9_999_999_999 });
  }
  rejectSession(id: number) {
    this.rejected.push(id);
    return Promise.resolve();
  }
  respond(topic: string, id: number, response: RpcResponse) {
    this.responses.push({ topic, id, response });
    return Promise.resolve();
  }
  unreachable = new Set<string>();
  disconnect(topic: string) {
    if (this.unreachable.has(topic)) return Promise.reject(new Error('relay down'));
    this.disconnected.push(topic);
    return Promise.resolve();
  }
  pendingRequests() {
    return this.pending;
  }
  discardRequest(topic: string, id: number) {
    this.discarded.push({ topic, id });
    this.pending = this.pending.filter((entry) => entry.topic !== topic || entry.id !== id);
    return Promise.resolve();
  }
  onRelayConnected(handler: () => void) {
    this.reconnects.add(handler);
    return () => {
      this.reconnects.delete(handler);
    };
  }
  activeSessions() {
    return this.sessions;
  }
  emitChainChanged() {
    return Promise.resolve();
  }
  destroy() {
    this.destroyed = true;
    return Promise.resolve();
  }

  fire(event: 'proposal' | 'request' | 'ended', payload: unknown): void {
    this.handlers.get(event)?.(payload as never);
  }
}

function setup(overrides: Partial<ManagerDeps> = {}) {
  const section = new MemorySection();
  const kits: FakeKit[] = [];
  const shown: ProposalAssessment[] = [];
  const toasts: string[] = [];
  const deps: ManagerDeps = {
    createKit: (storage) => {
      const kit = new FakeKit(storage);
      kits.push(kit);
      return Promise.resolve(kit);
    },
    checkPairingUri: () => ({ ok: true }),
    isOnline: () => true,
    nowSeconds: () => 1_000,
    scheduler,
    storageClock: () => 1_000,
    network: () => ({ mode: 'testnet', enabledChainIds: new Set([11155111]) }),
    phishing: () =>
      PhishingList.fromSnapshot({ block: [], allow: [], cursor: '1', sourceUpdatedAt: 999 }),
    knownDomains: ['uniswap.org'],
    signers: () => Promise.resolve([{ walletId: walletIdOf(1), address: account }]),
    signing: {} as SigningService,
    tokens: {
      onChainInfo: () => Promise.resolve(null),
      listedToken: () => Promise.resolve(null),
      add: () => Promise.resolve(),
    },
    ui: {
      showRefusal: () => Promise.resolve(),
      confirmWatchAsset: () => Promise.resolve('cancel'),
      declinedOnLock: () => undefined,
      toast: (code) => {
        toasts.push(code);
      },
      reviewProposal: (assessment) => {
        shown.push(assessment);
        return Promise.resolve({ decision: 'approve', walletId: walletIdOf(1) });
      },
    },
    pairingTimeoutMs: 15_000,
    ...overrides,
  };
  return { manager: new WalletConnectManager(deps), section, kits, shown, toasts };
}

const proposalEvent = {
  id: 7,
  proposal: {
    proposer: { name: 'Example', url: 'https://app.example.org' },
    verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
    requiredNamespaces: {
      eip155: { chains: ['eip155:11155111'], methods: ['personal_sign'], events: [] },
    },
    optionalNamespaces: {},
  } satisfies ProposalInput,
};

describe('lifecycle', () => {
  it('creates no client until a persona is unlocked', () => {
    const { kits } = setup();
    expect(kits).toHaveLength(0);
  });

  it('gives the client the persona storage, never anything else', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    expect(kits).toHaveLength(1);
    expect(kits[0]?.storage).toBeInstanceOf(PersonaStorage);
  });

  it('refuses to start twice without a stop', async () => {
    const { manager, section } = setup();
    await manager.start(section);
    await expect(manager.start(section)).rejects.toThrow('already_started');
  });

  it('flushes storage, destroys the client and forgets everything on stop', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    await kits[0]?.storage.setItem('k', 1);
    await manager.stop();
    await manager.released();
    expect(kits[0]?.destroyed).toBe(true);
    expect(section.writes).toEqual([{ k: '1' }]);
    await expect(kits[0]?.storage.setItem('later', 1)).resolves.toBeUndefined();
    expect(await kits[0]?.storage.getItem('later')).toBeUndefined();
    expect(section.writes).toEqual([{ k: '1' }]);
    await expect(manager.pair(uri)).resolves.toEqual({ ok: false, code: 'not_started' });
  });

  it('tells the user which sites were waiting when the wallet locked', async () => {
    const declined: (readonly string[])[] = [];
    const { manager, kits, section } = setup({
      ui: {
        showRefusal: () => Promise.resolve(),
        confirmWatchAsset: () => Promise.resolve('cancel'),
        toast: () => undefined,
        reviewProposal: () => Promise.resolve({ decision: 'approve', walletId: walletIdOf(1) }),
        declinedOnLock: (domains) => {
          declined.push(domains);
        },
      },
      signing: {
        sendTransaction: () => new Promise(() => undefined),
        signPersonalMessage: () => new Promise(() => undefined),
        signTypedData: () => new Promise(() => undefined),
      },
    });
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    if (kits[0] !== undefined) {
      kits[0].sessions = [
        {
          topic: 'topic-new',
          expiry: 9_999_999_999,
          chains: [11155111],
          account,
          peerUrl: 'https://app.example.org',
        },
      ];
    }
    kits[0]?.fire('request', {
      topic: 'topic-new',
      id: 1,
      chainId: 'eip155:11155111',
      method: 'eth_sendTransaction',
      params: [{ from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' }],
    });
    await new Promise((resolve) => setImmediate(resolve));
    await manager.stop();
    expect(declined).toEqual([['app.example.org']]);
  });

  it('declines a queued request to its dapp before the client is destroyed', async () => {
    const declined: (readonly string[])[] = [];
    const { manager, kits, section } = setup({
      ui: {
        showRefusal: () => Promise.resolve(),
        confirmWatchAsset: () => Promise.resolve('cancel'),
        toast: () => undefined,
        reviewProposal: () => Promise.resolve({ decision: 'approve', walletId: walletIdOf(1) }),
        declinedOnLock: (domains) => {
          declined.push(domains);
        },
      },
      signing: {
        sendTransaction: () => new Promise(() => undefined),
        signPersonalMessage: () => new Promise(() => undefined),
        signTypedData: () => new Promise(() => undefined),
      },
    });
    await manager.start(section);
    const kit = kits[0];
    if (kit === undefined) throw new Error('missing kit');
    kit.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    kit.sessions = [
      {
        topic: 'topic-new',
        expiry: 9_999_999_999,
        chains: [11155111],
        account,
        peerUrl: 'https://app.example.org',
      },
    ];
    for (const id of [1, 2]) {
      kit.fire('request', {
        topic: 'topic-new',
        id,
        chainId: 'eip155:11155111',
        method: 'eth_sendTransaction',
        params: [{ from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' }],
      });
    }
    await new Promise((resolve) => setImmediate(resolve));
    const sent: (() => void)[] = [];
    kit.respond = (topic, id, response) => {
      kit.responses.push({ topic, id, response });
      return new Promise<void>((resolve) => {
        sent.push(resolve);
      });
    };
    await manager.stop();
    // The one on screen and the one behind it are both answered, not only the queued one.
    expect(kit.responses.map((r) => r.id).sort()).toEqual([1, 2]);
    expect(kit.destroyed).toBe(false);
    sent.forEach((resolve) => {
      resolve();
    });
    await manager.released();
    expect(kit.destroyed).toBe(true);
    expect(declined).toEqual([['app.example.org', 'app.example.org']]);
  });

  describe('requests the client holds', () => {
    const transfer = {
      chainId: 'eip155:11155111',
      method: 'eth_sendTransaction',
      params: [{ from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' }],
    };
    const never = () => new Promise<never>(() => undefined);
    const hangingSigning = {
      sendTransaction: never,
      signPersonalMessage: never,
      signTypedData: never,
    };

    async function connected(overrides: Partial<ManagerDeps> = {}) {
      const declined: (readonly string[])[] = [];
      const unnamed: number[] = [];
      const shown: string[] = [];
      const harness = setup({
        signing: hangingSigning,
        ui: {
          showRefusal: () => {
            shown.push('refusal');
            return Promise.resolve();
          },
          confirmWatchAsset: () => Promise.resolve('cancel'),
          toast: () => undefined,
          reviewProposal: () => Promise.resolve({ decision: 'approve', walletId: walletIdOf(1) }),
          declinedOnLock: (domains, count = 0) => {
            declined.push(domains);
            unnamed.push(count);
          },
        },
        ...overrides,
      });
      await harness.manager.start(harness.section);
      const kit = harness.kits[0];
      if (kit === undefined) throw new Error('missing kit');
      kit.fire('proposal', proposalEvent);
      await new Promise((resolve) => setImmediate(resolve));
      kit.sessions = [
        {
          topic: 'topic-new',
          expiry: 9_999_999_999,
          chains: [11155111],
          account,
          peerUrl: 'https://app.example.org',
        },
      ];
      return { ...harness, kit, declined, unnamed, shown };
    }

    it('declines a request that waits in the client queue, never delivered, when the wallet locks', async () => {
      const { manager, kit, declined } = await connected();
      kit.fire('request', { topic: 'topic-new', id: 1, ...transfer });
      await new Promise((resolve) => setImmediate(resolve));
      // The client emits one request at a time; the second is only in its own store.
      kit.pending = [
        { topic: 'topic-new', id: 1 },
        { topic: 'topic-new', id: 2 },
      ];
      await manager.stop();
      expect(kit.responses.map((r) => r.id).sort()).toEqual([1, 2]);
      const queued = kit.responses.find((r) => r.id === 2);
      expect(queued?.response).toEqual({
        error: { code: 4001, message: 'User rejected the request' },
      });
      expect(declined).toEqual([['app.example.org', 'app.example.org']]);
    });

    it('counts a held request from a session it has no record of, without naming a site', async () => {
      const { manager, kit, declined, unnamed } = await connected();
      kit.pending = [{ topic: 'orphan', id: 3 }];
      await manager.stop();
      expect(kit.responses.map((r) => r.id)).toEqual([3]);
      expect(declined).toEqual([[]]);
      expect(unnamed).toEqual([1]);
    });

    it('lets the client destroy wait for the declines of requests it held', async () => {
      const { manager, kit } = await connected();
      kit.pending = [{ topic: 'topic-new', id: 2 }];
      const sent: (() => void)[] = [];
      kit.respond = (topic, id, response) => {
        kit.responses.push({ topic, id, response });
        return new Promise<void>((resolve) => {
          sent.push(resolve);
        });
      };
      await manager.stop();
      expect(kit.destroyed).toBe(false);
      sent.forEach((resolve) => {
        resolve();
      });
      await manager.released();
      expect(kit.destroyed).toBe(true);
    });

    it('declines a restored request on start and never shows it', async () => {
      const prompted: string[] = [];
      const { manager, kits, section } = setup({
        signing: {
          ...hangingSigning,
          sendTransaction: () => {
            prompted.push('sheet');
            return never();
          },
        },
        createKit: (storage) => {
          const created = new FakeKit(storage);
          created.pending = [{ topic: 'topic-old', id: 9 }];
          kits.push(created);
          return Promise.resolve(created);
        },
      });
      await manager.start(section);
      const kit = kits[0];
      if (kit === undefined) throw new Error('missing kit');
      expect(kit.responses.map((r) => r.id)).toEqual([9]);
      // The client hands the restored request over after its own delay.
      kit.fire('request', { topic: 'topic-old', id: 9, ...transfer });
      await new Promise((resolve) => setImmediate(resolve));
      expect(prompted).toEqual([]);
      expect(kit.responses).toHaveLength(1);
    });

    it('does not count a restored request in the lock notice', async () => {
      const lockNotices: (readonly string[])[] = [];
      const { manager, kits, section } = setup({
        createKit: (storage) => {
          const created = new FakeKit(storage);
          created.pending = [{ topic: 'topic-old', id: 9 }];
          kits.push(created);
          return Promise.resolve(created);
        },
        ui: {
          showRefusal: () => Promise.resolve(),
          confirmWatchAsset: () => Promise.resolve('cancel'),
          toast: () => undefined,
          reviewProposal: () => Promise.resolve({ decision: 'approve', walletId: walletIdOf(1) }),
          declinedOnLock: (domains) => {
            lockNotices.push(domains);
          },
        },
      });
      await manager.start(section);
      await manager.stop();
      expect(lockNotices).toEqual([]);
    });

    it('declines a restored request again whenever the relay connects, after the timed tries are used up', async () => {
      const { manager, kits, section } = setup({
        createKit: (storage) => {
          const created = new FakeKit(storage);
          created.pending = [{ topic: 'topic-old', id: 9 }];
          created.respond = (topic, id, response) => {
            created.responses.push({ topic, id, response });
            return created.responses.length < 6
              ? Promise.reject(new Error('offline'))
              : Promise.resolve();
          };
          kits.push(created);
          return Promise.resolve(created);
        },
      });
      await manager.start(section);
      const kit = kits[0];
      if (kit === undefined) throw new Error('missing kit');
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit.responses).toHaveLength(1);
      kit.reconnects.forEach((handler) => {
        handler();
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit.responses.map((r) => r.id)).toEqual([9, 9]);
      await manager.stop();
      expect(kit.reconnects.size).toBe(0);
    });

    it('removes a restored request whose session is gone, once, and never shows it', async () => {
      const prompted: string[] = [];
      const { manager, kits, section } = setup({
        signing: {
          ...hangingSigning,
          sendTransaction: () => {
            prompted.push('sheet');
            return never();
          },
        },
        createKit: (storage) => {
          const created = new FakeKit(storage);
          created.pending = [{ topic: 'topic-gone', id: 9 }];
          created.respond = (topic, id, response) => {
            created.responses.push({ topic, id, response });
            return Promise.reject(new SessionGoneError());
          };
          kits.push(created);
          return Promise.resolve(created);
        },
      });
      await manager.start(section);
      const kit = kits[0];
      if (kit === undefined) throw new Error('missing kit');
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit.discarded).toEqual([{ topic: 'topic-gone', id: 9 }]);
      kit.reconnects.forEach((handler) => {
        handler();
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit.responses).toHaveLength(1);
      kit.fire('request', { topic: 'topic-gone', id: 9, ...transfer });
      await new Promise((resolve) => setImmediate(resolve));
      expect(prompted).toEqual([]);
    });

    it('removes a request whose session is gone so the next one is delivered', async () => {
      const { manager, kits, section } = setup({ signing: hangingSigning });
      await manager.start(section);
      const kit = kits[0];
      if (kit === undefined) throw new Error('missing kit');
      kit.respond = (topic, id, response) => {
        kit.responses.push({ topic, id, response });
        return topic === 'topic-gone' ? Promise.reject(new SessionGoneError()) : Promise.resolve();
      };
      kit.fire('request', { topic: 'topic-gone', id: 4, ...transfer });
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit.discarded).toEqual([{ topic: 'topic-gone', id: 4 }]);
      kit.fire('request', { topic: 'topic-other', id: 5, ...transfer });
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit.responses.map((r) => r.id)).toEqual([4, 5]);
      expect(kit.discarded).toHaveLength(1);
    });

    it('leaves a request in place when its answer failed for any other reason', async () => {
      const { manager, kits, section } = setup({ signing: hangingSigning });
      await manager.start(section);
      const kit = kits[0];
      if (kit === undefined) throw new Error('missing kit');
      kit.respond = () => Promise.reject(new Error('offline'));
      kit.fire('request', { topic: 'topic-new', id: 4, ...transfer });
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit.discarded).toEqual([]);
    });

    it('drops the held requests of a session that ended, and only that session', async () => {
      const { manager, kits, section } = setup();
      await manager.start(section);
      const kit = kits[0];
      if (kit === undefined) throw new Error('missing kit');
      kit.pending = [
        { topic: 'topic-new', id: 3 },
        { topic: 'topic-new', id: 4 },
        { topic: 'topic-keep', id: 5 },
      ];
      kit.fire('ended', { topic: 'topic-new', reason: 'deleted' });
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit.discarded).toEqual([
        { topic: 'topic-new', id: 3 },
        { topic: 'topic-new', id: 4 },
      ]);
    });

    it('removes a held request whose session is gone when the wallet locks, without waiting', async () => {
      const { manager, kits, section } = setup();
      await manager.start(section);
      const kit = kits[0];
      if (kit === undefined) throw new Error('missing kit');
      kit.pending = [{ topic: 'topic-gone', id: 6 }];
      kit.respond = () => Promise.reject(new SessionGoneError());
      await manager.stop();
      await manager.released();
      expect(kit.discarded).toEqual([{ topic: 'topic-gone', id: 6 }]);
    });

    it('tries again to decline a restored request the relay could not take', async () => {
      const timers: { ms: number; run: () => void }[] = [];
      const { manager, kits, section } = setup({
        scheduler: {
          nowMs: () => 0,
          after: (ms, run) => {
            timers.push({ ms, run });
            return () => undefined;
          },
        },
        createKit: (storage) => {
          const created = new FakeKit(storage);
          created.pending = [{ topic: 'topic-old', id: 9 }];
          created.respond = (topic, id, response) => {
            created.responses.push({ topic, id, response });
            return created.responses.length === 1
              ? Promise.reject(new Error('offline'))
              : Promise.resolve();
          };
          kits.push(created);
          return Promise.resolve(created);
        },
      });
      await manager.start(section);
      await new Promise((resolve) => setImmediate(resolve));
      const kit = kits[0];
      expect(kit?.responses).toHaveLength(1);
      const retry = timers.find((timer) => timer.ms === 5_000);
      if (retry === undefined) throw new Error('no retry was scheduled');
      retry.run();
      await new Promise((resolve) => setImmediate(resolve));
      expect(kit?.responses.map((r) => r.id)).toEqual([9, 9]);
      expect(timers.filter((timer) => timer.ms === 5_000)).toHaveLength(1);
    });
  });

  it('locks without waiting for answers that never leave, then destroys the client at the bound', async () => {
    const timers: { ms: number; run: () => void; cancelled: boolean }[] = [];
    const { manager, kits, section } = setup({
      scheduler: {
        nowMs: () => 0,
        after: (ms, run) => {
          const timer = { ms, run, cancelled: false };
          timers.push(timer);
          return () => {
            timer.cancelled = true;
          };
        },
      },
      signing: {
        sendTransaction: () => new Promise(() => undefined),
        signPersonalMessage: () => new Promise(() => undefined),
        signTypedData: () => new Promise(() => undefined),
      },
    });
    await manager.start(section);
    const kit = kits[0];
    if (kit === undefined) throw new Error('missing kit');
    kit.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    kit.sessions = [
      {
        topic: 'topic-new',
        expiry: 9_999_999_999,
        chains: [11155111],
        account,
        peerUrl: 'https://app.example.org',
      },
    ];
    kit.fire('request', {
      topic: 'topic-new',
      id: 1,
      chainId: 'eip155:11155111',
      method: 'eth_sendTransaction',
      params: [{ from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' }],
    });
    await new Promise((resolve) => setImmediate(resolve));
    kit.respond = () => new Promise<void>(() => undefined);
    const timersBefore = timers.length;
    await manager.stop();
    expect(kit.destroyed).toBe(false);
    const bound = timers.slice(timersBefore).find((timer) => timer.ms === 2_000);
    if (bound === undefined) throw new Error('no bound was set');
    bound.run();
    await manager.released();
    expect(kit.destroyed).toBe(true);
  });

  it('says nothing on lock when no request was waiting', async () => {
    const declined: (readonly string[])[] = [];
    const { manager, section } = setup({
      ui: {
        showRefusal: () => Promise.resolve(),
        confirmWatchAsset: () => Promise.resolve('cancel'),
        toast: () => undefined,
        reviewProposal: () => Promise.resolve({ decision: 'cancel' }),
        declinedOnLock: (domains) => {
          declined.push(domains);
        },
      },
    });
    await manager.start(section);
    await manager.stop();
    expect(declined).toEqual([]);
  });

  it('still releases storage when the client fails to shut down', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    const kit = kits[0];
    if (kit === undefined) throw new Error('missing kit');
    kit.destroy = () => Promise.reject(new Error('relay'));
    await kit.storage.setItem('k', 1);
    await expect(manager.stop()).resolves.toBeUndefined();
    expect(section.writes).toEqual([{ k: '1' }]);
  });

  // The client restores its relay subscriptions from this storage, so what the first client saved
  // is what the second one subscribes to; and the first client, if it lingers, cannot alter it.
  it('hands the next unlock what the last one saved and ignores the old client afterwards', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    await kits[0]?.storage.setItem('wc@2:core:0.3//subscription', ['topic-a']);
    await manager.stop();
    await manager.start(section);
    expect(await kits[1]?.storage.getItem('wc@2:core:0.3//subscription')).toEqual(['topic-a']);
    await kits[0]?.storage.setItem('wc@2:core:0.3//messages', 'stale');
    await kits[0]?.storage.removeItem('wc@2:core:0.3//subscription');
    await manager.flush();
    expect(await kits[1]?.storage.getKeys()).toEqual(['wc@2:core:0.3//subscription']);
    expect(section.read()).toEqual({ 'wc@2:core:0.3//subscription': '["topic-a"]' });
  });

  it('starts a separate client with separate storage for a second persona', async () => {
    const first = setup();
    const second = setup();
    const sectionA = new MemorySection();
    const sectionB = new MemorySection();
    await first.manager.start(sectionA);
    await second.manager.start(sectionB);
    await first.kits[0]?.storage.setItem('wc@2:core:0.3//client_id', 'a');
    await first.manager.stop();
    expect(sectionB.read()).toEqual({});
    expect(await second.kits[0]?.storage.getKeys()).toEqual([]);
  });
});

describe('pairing', () => {
  it('maps an invalid link to invalid_link without contacting the relay', async () => {
    const { manager, kits, section } = setup({ checkPairingUri: () => ({ ok: false }) });
    await manager.start(section);
    expect(await manager.pair('nonsense')).toEqual({ ok: false, code: 'invalid_link' });
    expect(kits[0]?.paired).toEqual([]);
  });

  it('reports being offline before trying the relay', async () => {
    const { manager, kits, section } = setup({ isOnline: () => false });
    await manager.start(section);
    expect(await manager.pair(uri)).toEqual({ ok: false, code: 'offline' });
    expect(kits[0]?.paired).toEqual([]);
  });

  it('reports a relay failure as relay_unreachable', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    if (kits[0] !== undefined) kits[0].pairError = new Error('relay down');
    expect(await manager.pair(uri)).toEqual({ ok: false, code: 'relay_unreachable' });
  });

  it('hands the original link to the client once it checks out', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    expect(await manager.pair(uri)).toEqual({ ok: true });
    expect(kits[0]?.paired).toEqual([uri]);
  });

  it('reports dapp_no_response when no proposal arrives in time', async () => {
    let fire: () => void = () => undefined;
    const timed = {
      nowMs: () => 0,
      after: (_ms: number, run: () => void) => {
        fire = run;
        return () => undefined;
      },
    };
    const { manager, section } = setup({ scheduler: timed });
    await manager.start(section);
    const waiting = manager.pairAndWait(uri);
    await Promise.resolve();
    await Promise.resolve();
    fire();
    expect(await waiting).toEqual({ ok: false, code: 'dapp_no_response' });
  });
});

describe('a connection that fails after the user approved', () => {
  it('rejects the proposal and tells the user nothing was shared', async () => {
    const { manager, kits, section, toasts } = setup();
    await manager.start(section);
    const kit = kits[0];
    if (kit === undefined) throw new Error('no kit');
    kit.approveSession = () => Promise.reject(new Error('relay down'));
    kit.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(kit.rejected).toEqual([7]);
    expect(toasts).toEqual(['connect_failed']);
  });
});

describe('checking an app while it connects', () => {
  function withChecking() {
    const events: string[] = [];
    let cancel: () => void = () => undefined;
    const { manager, kits, section } = setup({
      ui: {
        showRefusal: () => Promise.resolve(),
        confirmWatchAsset: () => Promise.resolve('cancel'),
        declinedOnLock: () => undefined,
        toast: () => undefined,
        reviewProposal: () => {
          events.push('review');
          return Promise.resolve({ decision: 'approve', walletId: walletIdOf(1) });
        },
        checkingApp: (onCancel) => {
          events.push('checking');
          cancel = onCancel;
          return () => {
            events.push('done');
          };
        },
      },
    });
    return {
      manager,
      kits,
      section,
      events,
      cancel: () => {
        cancel();
      },
    };
  }

  it('tells the screen an app is being checked until its proposal arrives', async () => {
    const { manager, kits, section, events } = withChecking();
    await manager.start(section);
    const waiting = manager.pairAndWait(uri);
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual(['checking']);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(await waiting).toEqual({ ok: true });
    expect(events).toEqual(['checking', 'review', 'done']);
  });

  it('rejects the proposal when the user cancels the check, and shows no card for it', async () => {
    const { manager, kits, section, events, cancel } = withChecking();
    await manager.start(section);
    const waiting = manager.pairAndWait(uri);
    await new Promise((resolve) => setImmediate(resolve));
    cancel();
    expect(await waiting).toEqual({ ok: true });
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(kits[0]?.rejected).toEqual([7]);
    expect(events).not.toContain('review');
  });
});

describe('proposals', () => {
  it('shows the assessment and approves with the chosen account', async () => {
    const { manager, kits, section, shown } = setup();
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(shown[0]?.outcome).toBe('safe');
    expect(kits[0]?.approved).toEqual([
      {
        id: 7,
        namespaces: {
          eip155: {
            chains: ['eip155:11155111'],
            accounts: [`eip155:11155111:${account}`],
            methods: ['personal_sign'],
            events: ['chainChanged', 'accountsChanged'],
          },
        },
      },
    ]);
  });

  it('rejects the proposal when the user cancels', async () => {
    const { manager, kits, section } = setup({
      ui: {
        showRefusal: () => Promise.resolve(),
        confirmWatchAsset: () => Promise.resolve('cancel'),
        declinedOnLock: () => undefined,
        toast: () => undefined,
        reviewProposal: () => Promise.resolve({ decision: 'cancel' }),
      },
    });
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(kits[0]?.rejected).toEqual([7]);
    expect(kits[0]?.approved).toEqual([]);
  });

  it('never approves a blocked proposal, even if the screen says approve', async () => {
    const { manager, kits, section } = setup({
      phishing: () =>
        PhishingList.fromSnapshot({
          block: ['example.org'],
          allow: [],
          cursor: '1',
          sourceUpdatedAt: 999,
        }),
    });
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(kits[0]?.approved).toEqual([]);
    expect(kits[0]?.rejected).toEqual([7]);
  });

  it('records the session and shows the connected toast', async () => {
    const { manager, kits, section, toasts } = setup();
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(toasts).toContain('session_connected');
  });
});

describe('verification status', () => {
  async function requesterFor(validation: 'VALID' | 'UNKNOWN', surviveRecord = true) {
    const calls: { verified: boolean }[] = [];
    const signing: SigningService = {
      sendTransaction: (input) => {
        calls.push(input.requester);
        return Promise.resolve({ status: 'rejected' });
      },
      signPersonalMessage: () => Promise.resolve({ status: 'rejected' }),
      signTypedData: () => Promise.resolve({ status: 'rejected' }),
    };
    const { manager, kits, section } = setup({ signing });
    await manager.start(section);
    kits[0]?.fire('proposal', {
      ...proposalEvent,
      proposal: {
        ...proposalEvent.proposal,
        verify: { ...proposalEvent.proposal.verify, validation },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    if (kits[0] !== undefined) {
      kits[0].sessions = [
        {
          topic: surviveRecord ? 'topic-new' : 'orphan',
          expiry: 9_999_999_999,
          chains: [11155111],
          account,
          peerUrl: 'https://app.example.org',
        },
      ];
    }
    kits[0]?.fire('request', {
      topic: surviveRecord ? 'topic-new' : 'orphan',
      id: 1,
      chainId: 'eip155:11155111',
      method: 'eth_sendTransaction',
      params: [{ from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' }],
    });
    await new Promise((resolve) => setImmediate(resolve));
    return calls;
  }

  it('marks requests from a Verify-confirmed dapp as verified', async () => {
    expect(await requesterFor('VALID')).toEqual([
      { kind: 'dapp', domain: 'app.example.org', verified: true },
    ]);
  });

  it('marks requests from a dapp Verify could not confirm as unverified', async () => {
    expect(await requesterFor('UNKNOWN')).toEqual([
      { kind: 'dapp', domain: 'app.example.org', verified: false },
    ]);
  });

  it('refuses a request once the host the dapp claimed on connect is listed', async () => {
    let blocked: string[] = [];
    const { manager, kits, section, shown } = setup({
      phishing: () =>
        PhishingList.fromSnapshot({ block: blocked, allow: [], cursor: '1', sourceUpdatedAt: 999 }),
    });
    await manager.start(section);
    kits[0]?.fire('proposal', {
      ...proposalEvent,
      proposal: {
        ...proposalEvent.proposal,
        proposer: { name: 'Example', url: 'https://claimed.example.net' },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(shown).toHaveLength(1);
    blocked = ['claimed.example.net'];
    if (kits[0] !== undefined) {
      kits[0].sessions = [
        {
          topic: 'topic-new',
          expiry: 9_999_999_999,
          chains: [11155111],
          account,
          peerUrl: 'https://app.example.org',
        },
      ];
    }
    kits[0]?.fire('request', {
      topic: 'topic-new',
      id: 1,
      chainId: 'eip155:11155111',
      method: 'eth_sendTransaction',
      params: [{ from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' }],
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(kits[0]?.responses[0]?.response).toEqual({
      error: expect.objectContaining({ code: 4100 }) as unknown,
    });
  });

  it('refuses a request from a session with no surviving record', async () => {
    expect(await requesterFor('VALID', false)).toEqual([]);
  });
});

describe('sessions', () => {
  it('lists sessions with domain, account, networks and times', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    if (kits[0] !== undefined) {
      kits[0].sessions = [
        {
          topic: 'topic-new',
          expiry: 9_999_999_999,
          chains: [11155111],
          account,
          peerUrl: 'https://app.example.org',
        },
      ];
    }
    expect(manager.sessions()).toEqual([
      {
        topic: 'topic-new',
        domain: 'app.example.org',
        account,
        walletId: walletIdOf(1),
        chains: [11155111],
        verified: true,
        connectedAt: 1_000,
        lastUsedAt: 1_000,
      },
    ]);
  });

  it('carries the name a dapp gives itself, cleaned, apart from the verified domain', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    if (kits[0] !== undefined) {
      kits[0].sessions = [
        {
          topic: 'topic-new',
          expiry: 9_999_999_999,
          chains: [11155111],
          account,
          peerUrl: 'https://app.example.org',
          peerName: 'Example\u202E App',
        },
      ];
    }
    expect(manager.sessions()[0]?.claimedName).toBe('Example App');
  });

  it('leaves the name out when it is empty or only repeats the domain', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    const base = {
      topic: 'topic-new',
      expiry: 9_999_999_999,
      chains: [11155111],
      account,
      peerUrl: 'https://app.example.org',
    };
    if (kits[0] !== undefined) kits[0].sessions = [{ ...base, peerName: 'APP.example.org' }];
    expect(manager.sessions()[0]).not.toHaveProperty('claimedName');
    if (kits[0] !== undefined) kits[0].sessions = [{ ...base, peerName: '\u200B' }];
    expect(manager.sessions()[0]).not.toHaveProperty('claimedName');
  });

  it('never shows the URL the dapp gave when no record of the session survived', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    if (kits[0] !== undefined) {
      kits[0].sessions = [
        {
          topic: 'orphan',
          expiry: 9_999_999_999,
          chains: [1],
          account,
          peerUrl: 'https://Orphan.Example/path',
        },
      ];
    }
    expect(manager.sessions()[0]).toMatchObject({ topic: 'orphan', domain: 'unknown' });
  });

  it('disconnects one session and all sessions', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    if (kits[0] !== undefined) {
      kits[0].sessions = [
        { topic: 'a', expiry: 9_999_999_999, chains: [1], account, peerUrl: 'https://x.example' },
        { topic: 'b', expiry: 9_999_999_999, chains: [1], account, peerUrl: 'https://x.example' },
      ];
    }
    await manager.disconnect('a');
    await manager.disconnectAll();
    expect(kits[0]?.disconnected).toEqual(['a', 'a', 'b']);
  });

  it('disconnects every other app when one cannot be reached, then reports the failure', async () => {
    const { manager, kits, section } = setup();
    await manager.start(section);
    if (kits[0] !== undefined) {
      kits[0].sessions = [
        { topic: 'a', expiry: 9_999_999_999, chains: [1], account, peerUrl: 'https://x.example' },
        { topic: 'b', expiry: 9_999_999_999, chains: [1], account, peerUrl: 'https://x.example' },
      ];
      kits[0].unreachable.add('a');
    }
    await expect(manager.disconnectAll()).rejects.toThrow('relay down');
    expect(kits[0]?.disconnected).toEqual(['b']);
  });

  it('refuses to disconnect before the client is running', async () => {
    const { manager } = setup();
    await expect(manager.disconnect('a')).rejects.toThrow('WalletConnect is not running');
    await expect(manager.disconnectAll()).rejects.toThrow('WalletConnect is not running');
  });

  it('removes a session the dapp ended and says so', async () => {
    const { manager, kits, section, toasts } = setup();
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    kits[0]?.fire('ended', { topic: 'topic-new', reason: 'deleted' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(toasts).toContain('session_disconnected');
    expect(manager.sessions()).toEqual([]);
  });

  it('tells listeners when a session is approved, ended or disconnected, until they stop', async () => {
    const { manager, kits, section } = setup();
    const changed = jest.fn();
    const stopListening = manager.onSessionsChanged(changed);
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    expect(changed).toHaveBeenCalledTimes(1);
    kits[0]?.fire('ended', { topic: 'topic-new', reason: 'deleted' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(changed).toHaveBeenCalledTimes(2);
    await manager.disconnect('other');
    expect(changed).toHaveBeenCalledTimes(3);
    stopListening();
    await manager.disconnect('other');
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('removes an expired session and says so', async () => {
    const { manager, kits, section, toasts } = setup();
    await manager.start(section);
    kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    kits[0]?.fire('ended', { topic: 'topic-new', reason: 'expired' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(toasts.filter((code) => code === 'session_disconnected')).toHaveLength(1);
  });
});

describe('sessions bound to a wallet', () => {
  const other = '0x1111111111111111111111111111111111111111';
  const approve = (walletId = walletIdOf(1)) =>
    Promise.resolve<ReviewResult>({ decision: 'approve', walletId });
  const baseUi = {
    showRefusal: () => Promise.resolve(),
    confirmWatchAsset: () => Promise.resolve<'add' | 'cancel'>('cancel'),
    toast: () => undefined,
    declinedOnLock: () => undefined,
  };
  const listed: { walletId: WalletId; address: string }[] = [
    { walletId: walletIdOf(1), address: account },
    { walletId: walletIdOf(2), address: other },
  ];

  async function connected(
    signers: () => Promise<readonly { walletId: WalletId; address: string }[]>,
    walletId = walletIdOf(1),
  ) {
    const made = setup({ signers, ui: { ...baseUi, reviewProposal: () => approve(walletId) } });
    await made.manager.start(made.section);
    made.kits[0]?.fire('proposal', proposalEvent);
    await new Promise((resolve) => setImmediate(resolve));
    const held = (address: string) => {
      if (made.kits[0] !== undefined) {
        made.kits[0].sessions = [
          {
            topic: 'topic-new',
            expiry: 9_999_999_999,
            chains: [11155111],
            account: address,
            peerUrl: 'https://app.example.org',
          },
        ];
      }
    };
    held(walletId === walletIdOf(1) ? account : other);
    return { ...made, held };
  }

  it('approves the address the signer lists for the chosen wallet, and remembers the wallet', async () => {
    const { manager, kits } = await connected(() => Promise.resolve(listed), walletIdOf(2));
    expect(JSON.stringify(kits[0]?.approved)).toContain(other);
    expect(manager.sessions().map((session) => session.walletId)).toEqual([walletIdOf(2)]);
    expect(manager.sessionsFor(walletIdOf(2))).toHaveLength(1);
    expect(manager.sessionsFor(walletIdOf(1))).toHaveLength(0);
  });

  it('refuses a wallet the signer does not list as able to sign, such as a vault or a watched address', async () => {
    const { kits } = await connected(() => Promise.resolve(listed), walletIdOf(9));
    expect(kits[0]?.approved).toEqual([]);
    expect(kits[0]?.rejected).toEqual([7]);
  });

  it('ends a session when its wallet is no longer listed as able to sign', async () => {
    let current = listed;
    const { manager, kits } = await connected(() => Promise.resolve(current));
    current = [{ walletId: walletIdOf(2), address: other }];
    await manager.reconcile();
    expect(kits[0]?.disconnected).toEqual(['topic-new']);
    expect(manager.sessionsFor(walletIdOf(1))).toEqual([]);
  });

  it('ends a session whose wallet now holds another address', async () => {
    let current = listed;
    const { manager, kits } = await connected(() => Promise.resolve(current));
    current = [{ walletId: walletIdOf(1), address: other }];
    await manager.reconcile();
    expect(kits[0]?.disconnected).toEqual(['topic-new']);
  });

  it('reads the list again once when it fails, and keeps the session when the second read works', async () => {
    let calls = 0;
    const { manager, kits } = await connected(() => {
      calls += 1;
      return calls === 2 ? Promise.reject(new Error('busy')) : Promise.resolve(listed);
    });
    await manager.reconcile();
    expect(kits[0]?.disconnected).toEqual([]);
    expect(manager.sessions()).toHaveLength(1);
  });

  it('ends nothing when the list cannot be read at all', async () => {
    let failing = false;
    const { manager, kits } = await connected(() =>
      failing ? Promise.reject(new Error('down')) : Promise.resolve(listed),
    );
    failing = true;
    await manager.reconcile();
    expect(kits[0]?.disconnected).toEqual([]);
    expect(manager.sessions()).toHaveLength(1);
  });

  it('keeps a session whose wallet is still listed', async () => {
    const { manager, kits } = await connected(() => Promise.resolve(listed));
    await manager.reconcile();
    expect(kits[0]?.disconnected).toEqual([]);
    expect(manager.sessions()).toHaveLength(1);
  });

  it('ends the sessions of a wallet before it is removed, even if the relay cannot be reached', async () => {
    const { manager, kits } = await connected(() => Promise.resolve(listed));
    kits[0]?.unreachable.add('topic-new');
    await manager.endSessionsFor(walletIdOf(1));
    expect(manager.sessionsFor(walletIdOf(1))).toEqual([]);
  });

  it('leaves the sessions of other wallets alone when one wallet is removed', async () => {
    const { manager, kits } = await connected(() => Promise.resolve(listed), walletIdOf(2));
    await manager.endSessionsFor(walletIdOf(1));
    expect(kits[0]?.disconnected).toEqual([]);
    expect(manager.sessionsFor(walletIdOf(2))).toHaveLength(1);
  });

  it('binds a session from before wallets were listed to the wallet that holds its address', async () => {
    const { manager } = await connected(() => Promise.resolve(listed), walletIdOf(2));
    // An old record has no wallet; the address is what identifies it.
    const records = Reflect.get(manager, 'records') as Record<string, Record<string, unknown>>;
    const legacy = { ...records['topic-new'], walletId: undefined };
    Reflect.set(manager, 'records', { 'topic-new': legacy });
    expect(manager.sessions()[0]?.walletId).toBeNull();
    await manager.reconcile();
    expect(manager.sessionsFor(walletIdOf(2))).toHaveLength(1);
  });

  it('ends a session from before wallets were listed when no wallet holds its address', async () => {
    let current = listed;
    const { manager, kits } = await connected(() => Promise.resolve(current), walletIdOf(2));
    const records = Reflect.get(manager, 'records') as Record<string, Record<string, unknown>>;
    const legacy = { ...records['topic-new'], walletId: undefined };
    Reflect.set(manager, 'records', { 'topic-new': legacy });
    current = [{ walletId: walletIdOf(1), address: account }];
    await manager.reconcile();
    expect(kits[0]?.disconnected).toEqual(['topic-new']);
  });
});
