import { decodeFunctionData, encodeAbiParameters } from 'viem';

import { createChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import { delayAbi } from '../vaults/delayAbi';
import { adapterDeps, adapterReader, bookOf, pairingOf, vaultOf } from '../../test/fakes/adapter';
import { createSnapshotter } from './snapshot';

// A public node answers in a few hundred milliseconds, so the cost of a read is its call count.
const latencyMs = 300;
const headNumber = 20_000_000n;
const deployedAt = 15_000_000n;
const itemHash = `0x${'11'.repeat(32)}` as const;
const nodes = ['https://a.example', 'https://b.example'];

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
    call: (_to, data) => {
      const { functionName } = decodeFunctionData({ abi: delayAbi, data });
      const answer: Record<string, bigint> = {
        queueNonce: waiting,
        txCreatedAt: 10n,
        txHash: BigInt(itemHash),
      };
      return slow('call', word(answer[functionName] ?? 0n));
    },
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

function setup(waiting: bigint, state: 'checked' | 'provisional') {
  const meter: Meter = { calls: 0, byMethod: {} };
  const access = createChainAccess({
    makeReader: (_chain, url) => meteredReader(url, meter, waiting),
    now: () => 0,
    builtInUrls: { 84532: nodes },
  });
  const book = bookOf([pairingOf()], [vaultOf({ state: { kind: state } })]);
  const deps = adapterDeps({ book, deps: { access } });
  deps.vaultCore = { ...deps.vaultCore, itemHash: () => itemHash };
  return { meter, snapshotter: createSnapshotter(deps) };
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
    expect(meter.calls).toBeLessThanOrEqual(120);
    expect(elapsed).toBeLessThanOrEqual(20_000);
  });

  it('reads a provisional vault within the screen budget', async () => {
    const { meter, snapshotter } = setup(0n, 'provisional');
    const elapsed = await timed(() => snapshotter.snapshot());
    expect(meter.calls).toBeLessThanOrEqual(120);
    expect(elapsed).toBeLessThanOrEqual(20_000);
  });

  it('does not search for the start again on the next read', async () => {
    const { meter, snapshotter } = setup(2n, 'checked');
    await timed(() => snapshotter.snapshot());
    const searched = meter.byMethod['codeAt'] ?? 0;
    snapshotter.forget();
    await timed(() => snapshotter.snapshot());
    expect(meter.byMethod['codeAt']).toBe(searched);
  });
});
