import { walletIdOf } from '../../test/fakes/wallets';
import type { SigningService } from '../signing/types';
import {
  WalletConnectManager,
  type ActiveSession,
  type ManagerDeps,
  type WalletKitPort,
} from './manager';
import { PersonaStorage, type PersonaSection, type Scheduler } from './personaStorage';
import { PhishingList } from './phishing';
import type { ProposalInput } from './proposal';
import type { RpcResponse, SessionRequest } from './requests';

// What a session was trusted with at connect time is not a licence for later. A site can be
// listed as phishing after the user connected, and a dapp's own metadata must never become
// the name on the signing sheet.

const account = '0x52908400098527886E0F7030069857D2E4169EE7';
const scheduler: Scheduler = { nowMs: () => 0, after: () => () => undefined };
const section: PersonaSection = { read: () => ({}), write: () => Promise.resolve() };
const settle = () => new Promise((resolve) => setImmediate(resolve));

class Kit implements WalletKitPort {
  handlers = new Map<string, (event: never) => void>();
  sessions: ActiveSession[] = [];
  responses: { id: number; response: RpcResponse }[] = [];
  /** Runs while the approval is in flight, as relay messages can. */
  duringApproval: (() => void) | null = null;

  constructor(readonly storage: PersonaStorage) {}

  on(event: 'proposal' | 'request' | 'ended', handler: (payload: never) => void): () => void {
    this.handlers.set(event, handler);
    return () => this.handlers.delete(event);
  }
  pair() {
    return Promise.resolve();
  }
  approveSession() {
    this.sessions = [
      {
        topic: 'topic-new',
        expiry: 9_999_999_999,
        chains: [11155111],
        account,
        peerUrl: claimedUrl,
      },
    ];
    this.duringApproval?.();
    return Promise.resolve({ topic: 'topic-new', expiry: 9_999_999_999 });
  }
  rejectSession() {
    return Promise.resolve();
  }
  respond(_topic: string, id: number, response: RpcResponse) {
    this.responses.push({ id, response });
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
  activeSessions() {
    return this.sessions;
  }
  updateSessionChains() {
    return Promise.resolve();
  }
  emitChainChanged() {
    return Promise.resolve();
  }
  destroy() {
    return Promise.resolve();
  }
  fire(event: 'proposal' | 'request', payload: unknown): void {
    this.handlers.get(event)?.(payload as never);
  }
}

// The dapp claims a well-known name in its metadata; Verify says where it really is.
const claimedUrl = 'https://app.uniswap.org';
const realOrigin = 'https://swap-claim.example';

const proposal: ProposalInput = {
  proposer: { name: 'Uniswap', url: claimedUrl },
  verify: { validation: 'VALID', origin: realOrigin, isScam: false },
  requiredNamespaces: {
    eip155: { chains: ['eip155:11155111'], methods: ['eth_sendTransaction'], events: [] },
  },
  optionalNamespaces: {},
};

const sendRequest: SessionRequest = {
  topic: 'topic-new',
  id: 1,
  chainId: 'eip155:11155111',
  method: 'eth_sendTransaction',
  params: [{ from: account, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' }],
};

function setup(blocked: { domains: string[] }) {
  const kits: Kit[] = [];
  const requesters: { domain: string; verified: boolean }[] = [];
  const signing: SigningService = {
    sendTransaction: (input) => {
      requesters.push(input.requester);
      return Promise.resolve({ status: 'rejected' });
    },
    signPersonalMessage: () => Promise.resolve({ status: 'rejected' }),
    signTypedData: () => Promise.resolve({ status: 'rejected' }),
  };
  const deps: ManagerDeps = {
    createKit: (storage) => {
      const kit = new Kit(storage);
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
      PhishingList.fromSnapshot({
        block: blocked.domains,
        allow: [],
        cursor: '1',
        sourceUpdatedAt: 999,
      }),
    knownDomains: ['uniswap.org'],
    signers: () => Promise.resolve([{ walletId: walletIdOf(1), address: account }]),
    signing,
    tokens: {
      onChainInfo: () => Promise.resolve(null),
      listedToken: () => Promise.resolve(null),
      add: () => Promise.resolve(),
    },
    ui: {
      showRefusal: () => Promise.resolve(),
      confirmWatchAsset: () => Promise.resolve('cancel'),
      declinedOnLock: () => undefined,
      toast: () => undefined,
      reviewProposal: () => Promise.resolve({ decision: 'approve', walletId: walletIdOf(1) }),
    },
    pairingTimeoutMs: 15_000,
  };
  return { manager: new WalletConnectManager(deps), kits, requesters };
}

describe('a session whose site is listed as phishing after it connected', () => {
  it('sends none of its requests to the signer', async () => {
    const blocked = { domains: [] as string[] };
    const { manager, kits, requesters } = setup(blocked);
    await manager.start(section);
    kits[0]?.fire('proposal', { id: 7, proposal });
    await settle();

    // The list update arrives after the user approved the session.
    blocked.domains = ['swap-claim.example'];
    kits[0]?.fire('request', sendRequest);
    await settle();

    expect(requesters).toEqual([]);
    expect(kits[0]?.responses.map((entry) => entry.id)).toEqual([1]);
  });
});

describe('a request that arrives while the session is still being approved', () => {
  it('never names the dapp by the URL it claimed for itself', async () => {
    const { manager, kits, requesters } = setup({ domains: [] });
    await manager.start(section);
    const kit = kits[0];
    if (kit === undefined) throw new Error('missing kit');
    kit.duringApproval = () => {
      kit.fire('request', sendRequest);
    };
    kit.fire('proposal', { id: 7, proposal });
    await settle();
    await settle();

    for (const requester of requesters) {
      expect(requester.domain).not.toBe('app.uniswap.org');
    }
  });
});
