import type { Address } from 'viem';

import type { PairedState } from '../../modules/signer';
import { fakeReader } from '../../test/fakes/reader';
import { fakeSigner } from '../../test/fakes/signer';
import { accessWith, unavailableVaultCore } from '../../test/fakes/services';
import { supportedChains } from '../chains/chains';
import type { ChainReader } from '../rpc/reader';
import { emptyPersona, saveVault, type PersonaData } from '../store/persona';
import { createStore } from '../store/store';
import type { VaultCore } from '../vaults/core';
import type { QueueLoad } from '../vaults/queue';
import type { VaultRecord } from '../vaults/types';
import { createGuardianController, type GuardianDeps } from './controller';

const main: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const own: Address = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const safe: Address = '0x1111111111111111111111111111111111111111';
const delay: Address = '0x2222222222222222222222222222222222222222';
const canceller: Address = '0x3333333333333333333333333333333333333333';
const baseSepolia = supportedChains.find((entry) => entry.id === 84532);
if (baseSepolia === undefined) throw new Error('fixture chain missing');
const found = baseSepolia;

const paired: PairedState = {
  peer: {
    role: 'guardian',
    own,
    peer: main,
    peerLabel: 'iPhone 15',
    chainId: '84532',
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
    createdAt: '1765000000',
  },
  vaults: [{ chainId: '84532', safe, delay, canceller, guardian: own, owner: main }],
};

const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe,
    delay,
    canceller,
    owner: main,
    guardian: own,
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
  },
  guardianLabel: 'iPhone 15',
  createdBlock: 95n,
  createdAtMs: 1,
  watchedAtMs: null,
  queuedHere: [],
  tested: false,
};

const item = {
  nonce: 5n,
  fields: { to: main, value: 2n * 10n ** 18n, data: '0x', operation: 0 },
  txHash: `0x${'aa'.repeat(32)}`,
  queuedAt: 900n,
  unlocksAt: 1_000n,
  expiresAt: null,
  status: 'cooling',
  executable: false,
  foreign: false,
} as const;

const delayState = {
  txNonce: 5n,
  queueNonce: 7n,
  cooldown: 86_400n,
  expiration: 604_800n,
  headTimestamp: 950n,
};

const okQueue: QueueLoad = {
  kind: 'ok',
  state: delayState,
  items: [item, { ...item, nonce: 6n }],
  source: 'chain',
  serverIgnored: false,
  truncated: false,
  closed: [],
  historyComplete: true,
};

function reader(overrides: Partial<ChainReader> = {}): ChainReader {
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: 100n, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    priorityFee: () => Promise.resolve(10n),
    balance: () => Promise.resolve(10n ** 18n),
    transactionCount: () => Promise.resolve(0),
    estimateGas: () => Promise.resolve(60_000n),
    l1Fee: () => Promise.resolve(1n),
    feeHistory: () => Promise.resolve({ nextBaseFee: 1_000n, tips: [10n, 10n] }),
    broadcast: () => Promise.resolve('0x01'),
    receipt: () => Promise.resolve({ status: 'success', blockNumber: 101n, feePaid: 1n }),
    ...overrides,
  });
}

function make(
  options: {
    paired?: PairedState;
    persona?: PersonaData;
    core?: Partial<VaultCore>;
    readers?: ChainReader[] | null;
    queue?: QueueLoad;
    /** Successive answers of the queue read, the last one repeated. */
    queues?: QueueLoad[];
    loadQueue?: GuardianDeps['loadQueue'];
    onQueueRecord?: (record: VaultRecord) => void;
    signer?: ReturnType<typeof fakeSigner>;
    state?: typeof delayState | null;
    /** The Delay's txNonce once the stop is mined. */
    after?: bigint;
  } = {},
) {
  const persona = createStore(options.persona ?? emptyPersona);
  const watched: unknown[] = [];
  const cancelled: unknown[] = [];
  const verified: unknown[] = [];
  let reads = 0;
  const readers = options.readers === undefined ? [reader(), reader()] : options.readers;
  const deps: GuardianDeps = {
    chain: found,
    account: { signer: { kind: 'derived', index: 0 }, address: own, name: 'Guardian' },
    access: accessWith(readers ?? []),
    vaultCore: {
      ...unavailableVaultCore,
      verify: () => ({ kind: 'protected' }),
      guardianGasFloor: (_chainId, fee) => fee * 1_000n,
      cancelCall: (_config, state, newTxNonce) => {
        cancelled.push({ state, newTxNonce });
        return { to: canceller, data: '0xc0de', value: 0n };
      },
      ...options.core,
    },
    signer: options.signer ?? fakeSigner({ kind: 'signed', rawTransaction: '0x02aa' }),
    persona,
    paired: () => options.paired ?? paired,
    loadQueue: (stored, onWaiting) => {
      if (options.loadQueue !== undefined) return options.loadQueue(stored, onWaiting);
      options.onQueueRecord?.(stored);
      const next = options.queues?.length === 1 ? options.queues[0] : options.queues?.shift();
      return Promise.resolve(next ?? options.queue ?? okQueue);
    },
    readDelay: () => {
      reads += 1;
      if (options.state === null) return Promise.resolve(null);
      const before = options.state ?? delayState;
      return Promise.resolve(reads <= 1 ? before : { ...before, txNonce: options.after ?? 7n });
    },
    vaultWatch: (vault) => {
      watched.push(vault);
      return Promise.resolve(true);
    },
    nowMs: () => 5_000,
    sleep: () => Promise.resolve(),
    onVerified: (config) => {
      verified.push(config);
    },
    replaced: () => Promise.resolve({ status: 'ok' }),
    forgetVault: () => Promise.resolve({ status: 'forgotten' }),
  };
  return { controller: createGuardianController(deps), persona, watched, cancelled, verified };
}

describe('guardian controller', () => {
  it('has nothing to watch before a pairing', async () => {
    const { controller } = make({ paired: { peer: null, vaults: [] } });
    await controller.load();
    expect(controller.state.get().stage).toEqual({ kind: 'not-paired' });
  });

  it('is paired but has no vault until the plan frame was scanned', async () => {
    const { controller } = make({ paired: { peer: paired.peer, vaults: [] } });
    await controller.load();
    expect(controller.state.get().stage).toEqual({ kind: 'not-paired' });
    expect(controller.state.get().peerLabel).toBe('iPhone 15');
  });

  it('joins the pinned vault, remembers it and waits while the chain does not hold it yet', async () => {
    const { controller, persona, watched } = make({
      core: { verify: () => ({ kind: 'mismatch', field: 'notDeployed' }) },
    });
    await controller.load();
    expect(controller.state.get().stage).toEqual({ kind: 'waiting' });
    expect(persona.get().vaults).toHaveLength(1);
    expect(persona.get().vaults[0]?.config).toEqual(record.config);
    expect(persona.get().vaults[0]?.createdBlock).toBe(0n);
    expect(watched).toEqual([]);
  });

  it('leaves "not paired" as soon as the vault is pinned, before the chain answers', async () => {
    const never = () => new Promise<never>(() => undefined);
    const slow = reader({ code: never, call: never });
    const { controller } = make({ readers: [slow, slow] });
    void controller.load();
    await Promise.resolve();
    expect(controller.state.get().stage).toEqual({ kind: 'waiting' });
    expect(controller.state.get().loading).toBe(true);
  });

  it('shows the vault as watched only after the core accepts what the chain holds', async () => {
    const { controller, watched, persona } = make();
    await controller.load();
    const state = controller.state.get();
    expect(state.stage).toEqual({ kind: 'watching' });
    expect(state.queue).toEqual(okQueue);
    expect(watched).toEqual([{ chainId: 84532, safe, delay }]);
    expect(persona.get().vaults[0]?.watchedAtMs).toBe(5_000);
  });

  it('tells the signer to keep the pin only after the core accepts the vault', async () => {
    const accepted = make();
    await accepted.controller.load();
    expect(accepted.verified).toEqual([record.config]);
    const waiting = make({ core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) } });
    await waiting.controller.load();
    expect(waiting.verified).toEqual([]);
  });

  it('refuses a vault whose chain state differs and names the first difference', async () => {
    const { controller } = make({
      core: { verify: () => ({ kind: 'mismatch', field: 'owners' }) },
    });
    await controller.load();
    expect(controller.state.get().stage).toEqual({ kind: 'mismatch', field: 'owners' });
    expect(controller.state.get().queue).toBeNull();
  });

  it('keeps waiting without claiming anything when the chain cannot be read', async () => {
    const { controller } = make({ readers: null });
    await controller.load();
    expect(controller.state.get().stage).toEqual({ kind: 'waiting' });
    expect(controller.state.get().offline).toBe(true);
  });

  it('opens on a stored vault without joining it again', async () => {
    const { controller, persona } = make({ persona: saveVault(emptyPersona, record) });
    await controller.load();
    expect(persona.get().vaults).toHaveLength(1);
    expect(controller.state.get().record).toEqual(persona.get().vaults[0]);
  });

  describe('creation block', () => {
    it('does not search again once the block is known', async () => {
      const codeAt = jest.fn(() => Promise.resolve('0x6001' as const));
      const { controller, persona } = make({
        persona: saveVault(emptyPersona, record),
        readers: [reader({ codeAt }), reader({ codeAt })],
      });
      await controller.load();
      expect(codeAt).not.toHaveBeenCalled();
      expect(persona.get().vaults[0]?.createdBlock).toBe(95n);
    });

    it('keeps scanning from block 0 when the creation block cannot be found', async () => {
      const { controller, persona } = make();
      await controller.load();
      expect(persona.get().vaults[0]?.createdBlock).toBe(0n);
      expect(controller.state.get().stage).toEqual({ kind: 'watching' });
    });

    it('does not search while the vault is not on the chain yet', async () => {
      const codeAt = jest.fn(() => Promise.resolve('0x' as const));
      const { controller } = make({
        core: { verify: () => ({ kind: 'mismatch', field: 'notDeployed' }) },
        readers: [reader({ codeAt }), reader({ codeAt })],
      });
      await controller.load();
      expect(codeAt).not.toHaveBeenCalled();
    });

    it('leaves the search to the slot plan and reads from the stored block', async () => {
      const codeAt = jest.fn(() => Promise.resolve('0x6001' as const));
      const seen: bigint[] = [];
      const { controller } = make({
        persona: saveVault(emptyPersona, record),
        readers: [reader({ codeAt }), reader({ codeAt })],
        onQueueRecord: (stored) => seen.push(stored.createdBlock),
      });
      await controller.load();
      expect(codeAt).not.toHaveBeenCalled();
      expect(seen).toContain(95n);
    });
  });

  it('reads its own balance for the gas banner', async () => {
    const { controller } = make({
      readers: [
        reader({ balance: () => Promise.resolve(1n) }),
        reader({ balance: () => Promise.resolve(1n) }),
      ],
    });
    await controller.load();
    expect(controller.state.get().gas).toEqual({ kind: 'none' });
  });

  it('judges the balance against the core floor at the fee cap the next stop would use', async () => {
    const seen: bigint[] = [];
    const { controller } = make({
      core: {
        guardianGasFloor: (_chainId, fee) => {
          seen.push(fee);
          return 3_000n;
        },
      },
      readers: [
        reader({ balance: () => Promise.resolve(2_000n) }),
        reader({ balance: () => Promise.resolve(2_000n) }),
      ],
    });
    await controller.load();
    // Base fee 1_000 and tip 10 under the reader above: twice the base plus the tip.
    expect([...new Set(seen)]).toEqual([2_010n]);
    expect(controller.state.get().gas).toEqual({ kind: 'low', stops: 2 });
  });

  it('claims nothing when the core cannot price the chain', async () => {
    const { controller } = make({ core: { guardianGasFloor: () => null } });
    await controller.load();
    expect(controller.state.get().gas).toEqual({ kind: 'unknown' });
  });
});

describe('stopping a withdrawal', () => {
  async function ready(options: Parameters<typeof make>[0] = {}) {
    const made = make({ persona: saveVault(emptyPersona, record), ...options });
    await made.controller.load();
    return made;
  }

  it('cancels up to and including the chosen item and says how many earlier ones go too', async () => {
    const { controller, cancelled } = await ready();
    await controller.stop({ kind: 'item', nonce: 6n });
    expect(cancelled).toEqual([{ state: delayState, newTxNonce: 7n }]);
    const notice = controller.state.get().notice;
    expect(notice).toEqual({ kind: 'stopped', earlier: 1, to: main, value: 2n * 10n ** 18n });
  });

  it('reads the list again while the nodes still answer from before the stop was mined', async () => {
    const emptied: QueueLoad = { ...okQueue, state: { ...delayState, txNonce: 7n }, items: [] };
    const { controller } = await ready({
      queues: [...Array<QueueLoad>(12).fill(okQueue), emptied],
    });
    await controller.stop({ kind: 'all' });
    expect(controller.state.get().queue).toEqual(emptied);
  });

  it('drops a stopped item as soon as the chain counts it, even while the list reads stale', async () => {
    const { controller } = await ready({ queue: okQueue, after: 6n });
    await controller.stop({ kind: 'item', nonce: 5n });
    const queue = controller.state.get().queue;
    expect(queue?.kind === 'ok' && queue.state.txNonce).toBe(6n);
    expect(queue?.kind === 'ok' && queue.items.map((entry) => entry.nonce)).toEqual([6n]);
    await controller.load();
    expect(controller.state.get().queue).toEqual(queue);
  });

  it('keeps the list on screen when a later read fails, and says it is offline', async () => {
    let failing = false;
    const { controller } = await ready({
      loadQueue: () => Promise.resolve(failing ? { kind: 'unavailable' } : okQueue),
    });
    failing = true;
    await controller.load();
    expect(controller.state.get().queue).toEqual(okQueue);
    expect(controller.state.get().offline).toBe(true);
  });

  it('shows a read that ends while a newer one is still running', async () => {
    const emptied: QueueLoad = { ...okQueue, state: { ...delayState, txNonce: 7n }, items: [] };
    const gates = {
      first: Promise.withResolvers<undefined>(),
      second: Promise.withResolvers<undefined>(),
    };
    let phase: keyof typeof gates = 'first';
    const seen = { first: 0, second: 0 };
    const { controller } = make({
      persona: saveVault(emptyPersona, record),
      loadQueue: () => {
        const now = phase;
        seen[now] += 1;
        return gates[now].promise.then(() => (now === 'first' ? emptied : okQueue));
      },
    });
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const first = controller.load();
    while (seen.first === 0) await tick();
    phase = 'second';
    const second = controller.load();
    while (seen.second === 0) await tick();
    // Whatever the older read asks from now on is answered at once.
    phase = 'first';
    gates.first.resolve(undefined);
    await first;
    expect(controller.state.get().queue).toEqual(emptied);
    gates.second.resolve(undefined);
    await second;
  });

  it('shows the waiting withdrawals first and the past ones once they are proven', async () => {
    const quick: QueueLoad = { ...okQueue, historyComplete: false };
    const past = { ...item, nonce: 4n, status: 'cancelled' as const, foreign: false };
    const full: QueueLoad = { ...okQueue, closed: [past] };
    const history = Promise.withResolvers<QueueLoad>();
    const { controller } = make({
      persona: saveVault(emptyPersona, record),
      loadQueue: (_stored, onWaiting) => {
        // Pad vaults answer at once; only the real one has a past to prove.
        if (onWaiting === undefined) return Promise.resolve(okQueue);
        onWaiting(quick);
        return history.promise;
      },
    });
    const loading = controller.load();
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 200 && controller.state.get().queue === null; i += 1) await tick();
    expect(controller.state.get().queue).toEqual(quick);
    expect(controller.state.get().stage.kind).toBe('watching');
    expect(controller.state.get().loading).toBe(false);
    history.resolve(full);
    await loading;
    expect(controller.state.get().queue).toEqual(full);
  });

  it('keeps the newest list when an older read answers after it', async () => {
    const emptied: QueueLoad = { ...okQueue, state: { ...delayState, txNonce: 7n }, items: [] };
    let phase: 'old' | 'new' = 'old';
    let staleCalls = 0;
    let open = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { controller } = make({
      persona: saveVault(emptyPersona, record),
      loadQueue: () => {
        if (phase === 'new') return Promise.resolve(emptied);
        staleCalls += 1;
        return gate.then(() => okQueue);
      },
    });
    const older = controller.load();
    // Let the older read reach the chain before the newer one starts.
    while (staleCalls === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    phase = 'new';
    await controller.load();
    phase = 'old';
    open();
    await older;
    expect(controller.state.get().queue).toEqual(emptied);
  });

  it('stops everything by moving the head to the queue nonce', async () => {
    const { controller, cancelled } = await ready();
    await controller.stop({ kind: 'all' });
    expect(cancelled).toEqual([{ state: delayState, newTxNonce: 7n }]);
    expect(controller.state.get().notice).toEqual({ kind: 'stopped-all', count: 2 });
  });

  it('says so when the item ran before the stop was sent', async () => {
    const { controller, cancelled } = await ready({ state: { ...delayState, txNonce: 7n } });
    await controller.stop({ kind: 'item', nonce: 5n });
    expect(controller.state.get().notice).toEqual({ kind: 'executed-first' });
    expect(cancelled).toEqual([]);
  });

  it('does not sign when the chain cannot be read', async () => {
    const signer = fakeSigner({ kind: 'signed', rawTransaction: '0x02aa' });
    const { controller } = await ready({ signer, state: null });
    await controller.stop({ kind: 'all' });
    expect(controller.state.get().notice).toEqual({ kind: 'offline' });
    expect(signer.requests).toHaveLength(0);
  });

  it('is off when the core will not build the call', async () => {
    const { controller } = await ready({ core: { cancelCall: () => null } });
    await controller.stop({ kind: 'all' });
    expect(controller.state.get().notice).toEqual({ kind: 'failed' });
  });

  it('says there is not enough gas rather than failing at the chain', async () => {
    const poor = [
      reader({ balance: () => Promise.resolve(1n) }),
      reader({ balance: () => Promise.resolve(1n) }),
    ];
    const { controller } = await ready({ readers: poor });
    await controller.stop({ kind: 'all' });
    expect(controller.state.get().notice).toEqual({ kind: 'no-gas' });
  });

  it.each([
    [{ kind: 'cancelled' }, { kind: 'cancelled' }],
    [{ kind: 'locked' }, { kind: 'locked' }],
    [
      { kind: 'blocked', reasons: ['safe_not_paired'] },
      { kind: 'blocked', reasons: ['safe_not_paired'] },
    ],
  ] as const)('maps the signer outcome %j to a notice', async (outcome, notice) => {
    const { controller } = await ready({ signer: fakeSigner(outcome) });
    await controller.stop({ kind: 'all' });
    expect(controller.state.get().notice).toEqual(notice);
  });

  it('reports a reverted stop and never resends it', async () => {
    const reverted = () =>
      Promise.resolve({ status: 'reverted' as const, blockNumber: 101n, feePaid: 1n });
    const sent: string[] = [];
    const readers = [0, 1].map(() =>
      reader({
        receipt: reverted,
        broadcast: () => {
          sent.push('x');
          return Promise.resolve('0x01');
        },
      }),
    );
    const { controller } = await ready({ readers, after: 5n });
    await controller.stop({ kind: 'all' });
    expect(controller.state.get().notice).toEqual({ kind: 'reverted' });
    expect(sent).toHaveLength(2);
  });

  it('tells the user the item ran first when the stop reverted after the head moved past it', async () => {
    const reverted = () =>
      Promise.resolve({ status: 'reverted' as const, blockNumber: 101n, feePaid: 1n });
    const { controller } = await ready({
      readers: [reader({ receipt: reverted }), reader({ receipt: reverted })],
      after: 7n,
    });
    await controller.stop({ kind: 'item', nonce: 5n });
    expect(controller.state.get().notice).toEqual({ kind: 'executed-first' });
  });

  it('keeps the stop as sent while the receipt has not arrived', async () => {
    const pending = () => Promise.resolve(null);
    const { controller } = await ready({
      readers: [reader({ receipt: pending }), reader({ receipt: pending })],
    });
    await controller.stop({ kind: 'all' });
    expect(controller.state.get().notice?.kind).toBe('failed');
  });
});
