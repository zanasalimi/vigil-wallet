import { decodeFunctionData, encodeAbiParameters } from 'viem';

import { answerBatches } from '../../test/fakes/reader';
import { createChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import { delayAbi } from '../vaults/delayAbi';
import {
  adapterDeps,
  type AdapterOptions,
  adapterReader,
  bookOf,
  delayA,
  pairingOf,
  safeA,
  vaultOf,
} from '../../test/fakes/adapter';
import { emptyPersona, type PersonaData } from '../store/persona';
import { queueMemoryFor } from '../vaults/queue';
import { readSlots, recordFor } from '../vaults/slots';
import { vaultPair } from './chain';
import { createSnapshotter } from './snapshot';

// A mid-range phone on a public node sees about a second per call.
const latencyMs = 1_000;
const headNumber = 20_000_000n;
const deployedAt = 15_000_000n;
const itemHash = `0x${'11'.repeat(32)}` as const;
const nodes = ['https://a.example', 'https://b.example'];
// What a read may cost when the signer's slot plan is missing and every slot is padded.
const fallbackBudget = 700;
// The same padding looks for the start of every pad, one search after another, the first time only.
const fallbackMs = 80_000;

const word = (value: bigint): `0x${string}` => encodeAbiParameters([{ type: 'uint256' }], [value]);

interface Meter {
  calls: number;
  byMethod: Record<string, number>;
}

function meteredReader(url: string, meter: Meter, waiting: bigint): ChainReader {
  const slow = <T>(name: string, value: T): Promise<T> => {
    meter.calls += 1;
    meter.byMethod[name] = (meter.byMethod[name] ?? 0) + 1;
    return new Promise((resolve) =>
      setTimeout(() => {
        resolve(value);
      }, latencyMs),
    );
  };
  return adapterReader(url, {
    head: () => slow('head', { number: headNumber, timestamp: 1_000n, baseFeePerGas: 1_000n }),
    balance: () => slow('balance', 10n ** 18n),
    // A batch is one request on the wire, however many reads it holds.
    call: (to, data) =>
      answerBatches(
        (_target, single) => {
          const { functionName } = decodeFunctionData({ abi: delayAbi, data: single });
          const answer: Record<string, bigint> = {
            queueNonce: waiting,
            txCreatedAt: 10n,
            txHash: BigInt(itemHash),
          };
          return Promise.resolve(word(answer[functionName] ?? 0n));
        },
        () => 1_000n,
      )(to, data).then((answered) => slow('call', answered)),
    codeAt: (_address, block) => slow('codeAt', block >= deployedAt ? '0x6001' : '0x'),
    tokenBalances: (_owner, tokens) =>
      slow(
        'tokenBalances',
        tokens.map(() => 0n),
      ),
    priorityFee: () => slow('priorityFee', 100n),
    queueLogs: () =>
      slow(
        'queueLogs',
        Array.from({ length: Number(waiting) }, (_, at) => ({
          nonce: BigInt(at),
          txHash: itemHash,
          to: '0x00000000000000000000000000000000000000f1' as const,
          value: 1n,
          data: '0x' as const,
          operation: 0 as const,
          blockNumber: 16_000_000n,
        })),
      ),
    moduleExecutions: () => slow('moduleExecutions', []),
  });
}

/** Lets the searches that follow a read finish, as they would while the screen is open. */
const letSearchesFinish = (): Promise<void> => jest.advanceTimersByTimeAsync(10 * 60_000);

/** Runs `run` on a virtual clock and reports how long it took on the wire. */
async function timed(run: () => Promise<unknown>): Promise<number> {
  const state = { done: false };
  const pending = run().finally(() => {
    state.done = true;
  });
  let elapsed = 0;
  while (!state.done && elapsed < 20 * 60_000) {
    await jest.advanceTimersByTimeAsync(50);
    elapsed += 50;
  }
  await pending;
  return elapsed;
}

function setup(
  waiting: bigint,
  state: 'checked' | 'provisional',
  persona: PersonaData = emptyPersona,
  vault: AdapterOptions['vault'] = {},
) {
  const meter: Meter = { calls: 0, byMethod: {} };
  const access = createChainAccess({
    makeReader: (_chain, url) => meteredReader(url, meter, waiting),
    now: () => 0,
    builtInUrls: { 84532: nodes },
  });
  const book = bookOf([pairingOf()], [vaultOf({ state: { kind: state } })]);
  const deps = adapterDeps({ book, vault, deps: { access } });
  deps.persona.set(() => persona);
  deps.vaultCore = { ...deps.vaultCore, itemHash: () => itemHash };
  return { meter, deps, snapshotter: createSnapshotter(deps) };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('reading the vaults over a slow public node', () => {
  it('reads a vault with waiting withdrawals in a bounded number of calls', async () => {
    const { meter, snapshotter } = setup(2n, 'checked');
    let result: Awaited<ReturnType<typeof snapshotter.snapshot>> | null = null;
    const elapsed = await timed(async () => {
      result = await snapshotter.snapshot();
    });
    expect(result).toEqual(expect.objectContaining({ ok: true }));
    // A vault whose start is unknown used to scan 400 log ranges from block 0 and never reach the head.
    expect(meter.byMethod['queueLogs'] ?? 0).toBeLessThanOrEqual(2);
    // Without a slot plan the vault is padded to every slot, as a persona with none would be, so the
    // network pattern is the same whatever is held: twelve queue reads, not one.
    expect(meter.calls).toBeLessThanOrEqual(fallbackBudget);
    expect(elapsed).toBeLessThanOrEqual(fallbackMs);
  });

  it('searches for the start of a slot once, not on every read', async () => {
    const { meter, snapshotter } = setup(2n, 'checked');
    await timed(() => snapshotter.snapshot());
    const searched = meter.byMethod['codeAt'] ?? 0;
    expect(searched).toBeGreaterThan(0);
    snapshotter.forget();
    await timed(() => snapshotter.snapshot());
    expect(meter.byMethod['codeAt'] ?? 0).toBe(searched);
  });

  it('reads a provisional vault within the screen budget', async () => {
    const { meter, snapshotter } = setup(0n, 'provisional');
    const elapsed = await timed(() => snapshotter.snapshot());
    expect(meter.calls).toBeLessThanOrEqual(fallbackBudget);
    expect(elapsed).toBeLessThanOrEqual(fallbackMs);
  });

  it('uses the start the slot plan kept and does not search again', async () => {
    const { meter, deps, snapshotter } = setup(2n, 'checked', emptyPersona, {
      bookSlotPlan: () =>
        Promise.resolve({
          status: 'ok',
          reserves: [],
          slots: [{ chainId: '84532', safe: safeA, delay: delayA, real: true }],
        }),
    });
    deps.persona.set((persona) => ({
      ...persona,
      alerts: {
        ...persona.alerts,
        watches: [{ key: `84532|${safeA}`, nextAtMs: 0, creationBlock: '15000000' }],
      },
    }));
    await timed(() => snapshotter.snapshot());
    expect(meter.byMethod['codeAt'] ?? 0).toBe(0);
    expect(meter.byMethod['queueLogs'] ?? 0).toBeLessThanOrEqual(2);
  });

  const pad = (n: number): string => `0x00000000000000000000000000000000000000f${String(n)}`;

  async function fourSlots(real: boolean) {
    const meter: Meter = { calls: 0, byMethod: {} };
    const access = createChainAccess({
      makeReader: (_chain, url) => meteredReader(url, meter, 0n),
      now: () => 0,
      builtInUrls: { 84532: nodes },
    });
    const slots = [
      real
        ? { chainId: '84532', safe: safeA, delay: delayA, real: true }
        : { chainId: '84532', safe: pad(0), delay: pad(0), real: false },
      ...[1, 2, 3].map((n) => ({ chainId: '84532', safe: pad(n), delay: pad(n), real: false })),
    ];
    const book = real ? bookOf([pairingOf()], [vaultOf()]) : bookOf();
    const deps = adapterDeps({
      book,
      deps: { access },
      vault: { bookSlotPlan: () => Promise.resolve({ status: 'ok', reserves: [], slots }) },
    });
    const elapsed = await timed(() => createSnapshotter(deps).snapshot());
    await letSearchesFinish();
    return { elapsed, meter, deps };
  }

  it('reads all four padded slots in the time of one', async () => {
    const { elapsed } = await fourSlots(true);
    expect(elapsed).toBeLessThanOrEqual(20_000);
  });

  it('reads a slot with one batched request per source for its counters and clock', async () => {
    const { meter } = await fourSlots(true);
    // Four slots, two sources each. The counters, the cooldown, the expiry and the clock were
    // five separate requests per source before they were batched.
    expect(meter.byMethod['call']).toBe(8);
  });

  it('looks the same with a vault as without one: same requests', async () => {
    const normal = await fourSlots(true);
    const duress = await fourSlots(false);
    expect(duress.meter.byMethod).toEqual(normal.meter.byMethod);
    expect(duress.meter.calls).toBe(normal.meter.calls);
  });

  it('keeps one queue request per vault in flight and a bounded count under a slow server', async () => {
    const meter: Meter = { calls: 0, byMethod: {} };
    const access = createChainAccess({
      makeReader: (_chain, url) => meteredReader(url, meter, 0n),
      now: () => 0,
      builtInUrls: { 84532: nodes },
    });
    const slots = [
      { chainId: '84532', safe: safeA, delay: delayA, real: true },
      ...[1, 2, 3].map((n) => ({ chainId: '84532', safe: pad(n), delay: pad(n), real: false })),
    ];
    const asked: string[] = [];
    const open = new Map<string, number>();
    let mostOpen = 0;
    const deps = adapterDeps({
      book: bookOf([pairingOf()], [vaultOf()]),
      deps: {
        access,
        every: (run, ms) => {
          const timer = setInterval(run, ms);
          return () => {
            clearInterval(timer);
          };
        },
        backend: {
          ...adapterDeps().backend,
          vaultQueue: async (query) => {
            asked.push(query.delay);
            const now = (open.get(query.delay) ?? 0) + 1;
            open.set(query.delay, now);
            mostOpen = Math.max(mostOpen, now);
            await new Promise((resolve) => setTimeout(resolve, 25_000));
            open.set(query.delay, (open.get(query.delay) ?? 1) - 1);
            return { ok: false, reason: 'unavailable' };
          },
        },
      },
      vault: { bookSlotPlan: () => Promise.resolve({ status: 'ok', reserves: [], slots }) },
    });
    const snapshotter = createSnapshotter(deps);
    const stop = snapshotter.subscribe(() => undefined);
    // Several screens ask for the lists every few seconds, as hooks on a busy tab do.
    const screens = setInterval(() => {
      void snapshotter.snapshot();
      void snapshotter.snapshot();
    }, 3_000);
    await jest.advanceTimersByTimeAsync(90_000);
    clearInterval(screens);
    stop();
    expect(mostOpen).toBe(1);
    // Four slots, and a new read only after the last one ended: 0 s, 30 s, 60 s and 90 s.
    expect(asked.length).toBeLessThanOrEqual(16);
  });

  it('joins the alert prefetch to a running vault read through the shared memory', async () => {
    const meter: Meter = { calls: 0, byMethod: {} };
    const access = createChainAccess({
      makeReader: (_chain, url) => meteredReader(url, meter, 0n),
      now: () => 0,
      builtInUrls: { 84532: nodes },
    });
    const open = new Map<string, number>();
    let mostOpen = 0;
    const deps = adapterDeps({
      book: bookOf([pairingOf()], [vaultOf()]),
      deps: {
        access,
        backend: {
          ...adapterDeps().backend,
          vaultQueue: async (query) => {
            const now = (open.get(query.delay) ?? 0) + 1;
            open.set(query.delay, now);
            mostOpen = Math.max(mostOpen, now);
            await new Promise((resolve) => setTimeout(resolve, 5_000));
            open.set(query.delay, (open.get(query.delay) ?? 1) - 1);
            return { ok: false, reason: 'unavailable' };
          },
        },
      },
    });
    const pair = vaultPair(access);
    if (pair === null) throw new Error('no pair');
    const record = recordFor({ chainId: 84532, safe: safeA, delay: delayA });
    await timed(() =>
      Promise.all([
        createSnapshotter(deps).snapshot(),
        readSlots(
          {
            pair,
            core: deps.vaultCore,
            vaultQueue: deps.backend.vaultQueue,
            memory: queueMemoryFor(deps.book),
          },
          pair,
          84532,
          [record],
        ),
      ]),
    );
    expect(mostOpen).toBe(1);
  });
});
