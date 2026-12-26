import { walletIdOf } from '../../test/fakes/wallets';
import { ProjectIdMissingError } from './errors';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { defaultSettings } from '../wallet/settings';
import type { ShellSession } from '../shell/controller';
import type { SigningService } from '../signing/types';
import { createWalletConnectGateway } from './gateway';
import type { ActiveSession, ProposalEvent, WalletKitPort } from './manager';
import { PhishingList } from './phishing';
import type { PersonaStorage } from './personaStorage';
import { createWalletConnectRuntime, type WalletConnectRuntimeDeps } from './runtime';

const account = '0x52908400098527886E0F7030069857D2E4169EE7';
const uri = 'wc:abc@2?relay-protocol=irn&symKey=00';

class FakeKit implements WalletKitPort {
  handlers = new Map<string, (event: never) => void>();
  paired: string[] = [];
  destroyed = false;
  constructor(readonly storage: PersonaStorage) {}
  on(event: 'proposal' | 'request' | 'ended', handler: (payload: never) => void) {
    this.handlers.set(event, handler);
    return () => {
      this.handlers.delete(event);
    };
  }
  pair(value: string) {
    this.paired.push(value);
    return Promise.resolve();
  }
  approveSession() {
    return Promise.resolve({ topic: 't', expiry: 9_999_999_999 });
  }
  rejectSession() {
    return Promise.resolve();
  }
  respond() {
    return Promise.resolve();
  }
  disconnect() {
    return Promise.resolve();
  }
  pendingRequests() {
    return [];
  }
  discardRequest() {
    return Promise.resolve();
  }
  onRelayConnected() {
    return () => undefined;
  }
  activeSessions(): ActiveSession[] {
    return [];
  }
  emitChainChanged() {
    return Promise.resolve();
  }
  destroy() {
    this.destroyed = true;
    return Promise.resolve();
  }
  propose(event: ProposalEvent) {
    this.handlers.get('proposal')?.(event as never);
  }
}

function session(): ShellSession & { sealed: number } {
  const persona = createStore(emptyPersona);
  const parts = {
    persona,
    settings: createStore(defaultSettings),
    sealed: 0,
    flush: () => {
      parts.sealed += 1;
      return Promise.resolve();
    },
  };
  return parts;
}

function setup(overrides: Partial<WalletConnectRuntimeDeps> = {}) {
  const gateway = createWalletConnectGateway();
  const kits: FakeKit[] = [];
  const reviews: string[][] = [];
  const deps: WalletConnectRuntimeDeps = {
    gateway,
    createKit: (storage) => {
      const kit = new FakeKit(storage);
      kits.push(kit);
      return Promise.resolve(kit);
    },
    checkPairingUri: () => ({ ok: true }),
    isOnline: () => true,
    nowSeconds: () => 1_000,
    scheduler: { nowMs: () => 0, after: () => () => undefined },
    phishing: () => PhishingList.empty(),
    knownDomains: [],
    accounts: () => Promise.resolve([{ walletId: walletIdOf(1), address: account }]),
    signing: {} as SigningService,
    tokens: () => ({
      onChainInfo: () => Promise.resolve(null),
      listedToken: () => Promise.resolve(null),
      add: () => Promise.resolve(),
    }),
    ui: {
      showRefusal: () => Promise.resolve(),
      confirmWatchAsset: () => Promise.resolve('cancel'),
      declinedOnLock: () => undefined,
      toast: () => undefined,
      reviewProposal: (assessment) => {
        reviews.push([...assessment.signingAccounts]);
        return Promise.resolve({ decision: 'cancel' });
      },
    },
    pairingTimeoutMs: 15_000,
    ...overrides,
  };
  return { runtime: createWalletConnectRuntime(deps), gateway, kits, reviews };
}

describe('WalletConnect runtime', () => {
  it('holds a pairing asked for before any persona has unlocked, and answers it on lock', async () => {
    const { runtime, gateway } = setup();
    const pending = gateway.pair(uri);
    await runtime.stop();
    expect(await pending).toEqual({ ok: false, code: 'not_started' });
  });

  it('attaches the manager to the gateway once the client is up', async () => {
    const { runtime, gateway, kits } = setup();
    await runtime.start(session());
    const pairing = gateway.pair(uri);
    await Promise.resolve();
    expect(kits[0]?.paired).toEqual([uri]);
    kits[0]?.propose({
      id: 1,
      proposal: {
        proposer: { name: 'Example', url: 'https://app.example.org' },
        verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
        requiredNamespaces: {},
        optionalNamespaces: {},
      },
    });
    expect(await pairing).toEqual({ ok: true });
  });

  it('lets a pairing that arrives while the client is starting wait for it', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { runtime, gateway, kits } = setup({
      accounts: () => gate.then(() => [{ walletId: walletIdOf(1), address: account }]),
    });
    const starting = runtime.start(session());
    const pairing = gateway.pair(uri);
    release();
    await starting;
    await Promise.resolve();
    expect(kits[0]?.paired).toEqual([uri]);
    kits[0]?.propose({
      id: 1,
      proposal: {
        proposer: { name: 'Example', url: 'https://app.example.org' },
        verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
        requiredNamespaces: {},
        optionalNamespaces: {},
      },
    });
    expect(await pairing).toEqual({ ok: true });
  });

  it('gives the dapp review the persona accounts that can sign', async () => {
    const { runtime, kits, reviews } = setup();
    await runtime.start(session());
    kits[0]?.propose({
      id: 1,
      proposal: {
        proposer: { name: 'Example', url: 'https://app.example.org' },
        verify: { validation: 'VALID', origin: 'https://app.example.org', isScam: false },
        requiredNamespaces: {},
        optionalNamespaces: {},
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reviews).toEqual([[account]]);
  });

  it('detaches from the gateway and destroys the client on stop', async () => {
    const { runtime, gateway, kits } = setup();
    await runtime.start(session());
    await runtime.stop();
    expect(kits[0]?.destroyed).toBe(true);
    const late = gateway.pair(uri);
    await Promise.resolve();
    expect(kits[0]?.paired).toEqual([]);
    await runtime.stop();
    expect(await late).toEqual({ ok: false, code: 'not_started' });
  });

  it('keeps the client records in the persona and seals them with the session', async () => {
    const parts = session();
    const { runtime, kits } = setup();
    await runtime.start(parts);
    await kits[0]?.storage.setItem('k', { a: 1 });
    await runtime.flush();
    expect(parts.persona.get().walletConnect).not.toEqual({});
    expect(parts.sealed).toBeGreaterThan(0);
  });

  it('says WalletConnect is not set up when the project id is missing', async () => {
    const { runtime, gateway } = setup({
      createKit: () => Promise.reject(new ProjectIdMissingError()),
    });
    await runtime.start(session());
    expect(await gateway.pair(uri)).toEqual({ ok: false, code: 'chain_unsupported' });
  });

  it('stays detached, and does not throw, when the client cannot start', async () => {
    const { runtime, gateway } = setup({ createKit: () => Promise.reject(new Error('relay')) });
    await expect(runtime.start(session())).resolves.toBeUndefined();
    expect(await gateway.pair(uri)).toEqual({ ok: false, code: 'not_started' });
    await expect(runtime.stop()).resolves.toBeUndefined();
  });

  it('returns from stop while the client is still shutting down, and starts the next one after it', async () => {
    let finish: () => void = () => undefined;
    const created: FakeKit[] = [];
    const { runtime } = setup({
      createKit: (storage) => {
        const kit = new FakeKit(storage);
        if (created.length === 0) {
          kit.destroy = () =>
            new Promise<void>((resolve) => {
              finish = resolve;
            });
        }
        created.push(kit);
        return Promise.resolve(kit);
      },
    });
    await runtime.start(session());
    await runtime.stop();
    // stop() has returned although destroy() has not: a lock never waits for the relay.
    const next = runtime.start(session());
    await new Promise((resolve) => setImmediate(resolve));
    expect(created).toHaveLength(1);
    finish();
    await next;
    expect(created).toHaveLength(2);
  });

  it('returns from stop at once while the client is still being built, then destroys it unseen', async () => {
    let built: (kit: FakeKit) => void = () => undefined;
    const created: FakeKit[] = [];
    const { runtime, gateway } = setup({
      createKit: (storage) => {
        const kit = new FakeKit(storage);
        created.push(kit);
        return new Promise<FakeKit>((resolve) => {
          built = resolve;
        });
      },
    });
    const starting = runtime.start(session());
    await new Promise((resolve) => setImmediate(resolve));
    await runtime.stop();
    const kit = created[0];
    if (kit === undefined) throw new Error('client was never requested');
    built(kit);
    await starting;
    await new Promise((resolve) => setImmediate(resolve));
    expect(kit.destroyed).toBe(true);
    const late = gateway.pair(uri);
    await runtime.stop();
    expect(await late).toEqual({ ok: false, code: 'not_started' });
  });

  it('can start again for the next persona after a stop', async () => {
    const { runtime, kits } = setup();
    await runtime.start(session());
    await runtime.stop();
    await runtime.start(session());
    expect(kits).toHaveLength(2);
    expect(kits[1]?.storage).not.toBe(kits[0]?.storage);
  });
});
