import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  type Address,
  type Hex,
} from 'viem';

import { decodeDelayCall } from '../../test/fakes/delay';
import { answerBatches, fakeReader } from '../../test/fakes/reader';
import type { ChainReader, ModuleExecutionLog, QueueLog } from '../rpc/reader';
import { delayAbi } from './delayAbi';
import { emptyQueueMemory, keepReadable, loadQueue, type QueueLoad } from './queue';
import type { ServerQueue, ServerQueueItem } from './serverQueue';
import type { VaultRecord } from './types';

const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const guardian = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const safe = '0x1111111111111111111111111111111111111111';
const delay = '0x2222222222222222222222222222222222222222';
const other = '0x4444444444444444444444444444444444444444';
const hashOf = (nonce: bigint): Hex => `0x${nonce.toString(16).padStart(64, '0')}`;
const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

const record: VaultRecord = {
  config: {
    chainId: 84532,
    safe,
    delay,
    canceller: '0x3333333333333333333333333333333333333333',
    owner,
    guardian,
    cooldownSecs: 172_800,
    expirationSecs: 604_800,
  },
  guardianLabel: 'Pixel 8',
  createdBlock: 100n,
  createdAtMs: 0,
  watchedAtMs: null,
  queuedHere: [hashOf(5n)],
  tested: false,
};

/** A chain with items 5 and 6 queued, each one second later than the one before. */
function chain(overrides: Partial<ChainReader> = {}, head = 1_300_000n): ChainReader {
  const { call: single, ...rest } = overrides;
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: 500n, timestamp: head, baseFeePerGas: 1n }),
    call: answerBatches(
      single ??
        ((_to, data) => {
          const { functionName, nonce } = decodeDelayCall(data);
          switch (functionName) {
            case 'txNonce':
              return Promise.resolve(word(5n));
            case 'queueNonce':
              return Promise.resolve(word(7n));
            case 'txCooldown':
              return Promise.resolve(word(172_800n));
            case 'txExpiration':
              return Promise.resolve(word(604_800n));
            case 'txHash':
              return Promise.resolve(hashOf(nonce));
            case 'txCreatedAt':
              return Promise.resolve(word(1_000_000n + nonce * 1000n));
          }
        }),
      () => head,
    ),
    queueLogs: () => Promise.resolve([]),
    ...rest,
  });
}

const serverItem = (nonce: bigint, overrides: Partial<ServerQueueItem> = {}): ServerQueueItem => ({
  nonce,
  txHash: hashOf(nonce),
  to: owner,
  value: nonce,
  data: '0x',
  operation: 0,
  txFrom: owner,
  ...overrides,
});
const page = (items: ServerQueueItem[], overrides: Partial<ServerQueue> = {}): ServerQueue => ({
  queueNonce: 7n,
  txNonce: 5n,
  cooldown: 172_800n,
  expiration: 604_800n,
  items,
  toNonce: 7n,
  hasMore: false,
  ...overrides,
});
const logOf = (nonce: bigint, overrides: Partial<QueueLog> = {}): QueueLog => ({
  nonce,
  txHash: hashOf(nonce),
  to: owner,
  value: nonce,
  data: '0x',
  operation: 0,
  blockNumber: 200n,
  ...overrides,
});

// The fake core hashes an item to the hash its value encodes, so a tampered field changes the hash.
const core = {
  itemHash: (item: { value: bigint; to: Address }): Hex | null =>
    item.to === other ? null : hashOf(item.value),
};

function deps(reader: ChainReader, vaultQueue: (query: unknown) => Promise<unknown>) {
  return {
    pair: [reader, reader] as const,
    core,
    vaultQueue: vaultQueue as never,
    sleep: () => Promise.resolve(),
  };
}
const ok = (queue: ServerQueue) => () => Promise.resolve({ ok: true, page: queue });
const down = () => Promise.resolve({ ok: false, reason: 'unavailable' });

describe('loadQueue', () => {
  it('shows the server items once each matches the chain, with statuses from the chain clock', async () => {
    const result = await loadQueue(
      deps(chain({}, 1_100_000n), ok(page([serverItem(5n), serverItem(6n)]))),
      record,
    );
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.source).toBe('server');
    expect(result.serverIgnored).toBe(false);
    expect(result.items.map((item) => [item.nonce, item.status, item.executable])).toEqual([
      [5n, 'cooling', false],
      [6n, 'cooling', false],
    ]);
    expect(result.items.map((item) => item.foreign)).toEqual([false, true]);
    expect(result.items[0]).toMatchObject({ queuedAt: 1_005_000n, unlocksAt: 1_177_800n });
  });

  it('lets only the ready head run, and marks a later ready item as waiting', async () => {
    const result = await loadQueue(
      deps(chain({}, 1_200_000n), ok(page([serverItem(5n), serverItem(6n)]))),
      record,
    );
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.items.map((item) => [item.status, item.executable])).toEqual([
      ['ready', true],
      ['ready', false],
    ]);
  });

  it('is an empty queue when nothing is waiting, and still asks the server once for the request shape', async () => {
    const reader = chain({
      call: (_to, data) => {
        const { functionName } = decodeFunctionData({ abi: delayAbi, data });
        return Promise.resolve(functionName === 'txCooldown' ? word(172_800n) : word(5n));
      },
    });
    const server = jest.fn(down);
    const result = await loadQueue(deps(reader, server), record);
    expect(result).toMatchObject({ kind: 'ok', items: [] });
    expect(server).toHaveBeenCalledTimes(1);
  });

  it('ignores a server list whose hash does not match the chain and reads the logs instead', async () => {
    const forged = page([serverItem(5n), serverItem(6n, { value: 99n })]);
    const reader = chain({ queueLogs: () => Promise.resolve([logOf(5n), logOf(6n)]) });
    const result = await loadQueue(deps(reader, ok(forged)), record);
    expect(result).toMatchObject({ kind: 'ok', source: 'chain', serverIgnored: true });
  });

  it('ignores a server list with the wrong number of items', async () => {
    const short = page([serverItem(5n)]);
    const reader = chain({ queueLogs: () => Promise.resolve([logOf(5n), logOf(6n)]) });
    const result = await loadQueue(deps(reader, ok(short)), record);
    expect(result).toMatchObject({ kind: 'ok', source: 'chain', serverIgnored: true });
  });

  it('reads the logs without a notice when the server is simply unavailable', async () => {
    const reader = chain({ queueLogs: () => Promise.resolve([logOf(5n), logOf(6n)]) });
    const result = await loadQueue(deps(reader, down), record);
    expect(result).toMatchObject({ kind: 'ok', source: 'chain', serverIgnored: false });
  });

  it('reads the logs for an item whose data the server left out', async () => {
    const reader = chain({ queueLogs: () => Promise.resolve([logOf(5n), logOf(6n)]) });
    const result = await loadQueue(
      deps(reader, ok(page([serverItem(5n), serverItem(6n, { data: null })]))),
      record,
    );
    expect(result).toMatchObject({ kind: 'ok', source: 'chain' });
  });

  it('reads the logs from the second node when the first refuses the range', async () => {
    const narrow = chain({
      queueLogs: () => Promise.reject(new Error('eth_getLogs is limited to a 200 range')),
    });
    const wide = chain({ queueLogs: () => Promise.resolve([logOf(5n), logOf(6n)]) });
    const result = await loadQueue(
      { ...deps(narrow, down), pair: [narrow, wide] as const },
      record,
    );
    expect(result).toMatchObject({ kind: 'ok', source: 'chain' });
  });

  it('keeps the state but shows no items when the chain cannot vouch for one', async () => {
    const reader = chain({ queueLogs: () => Promise.resolve([logOf(5n)]) });
    const result = await loadQueue(deps(reader, down), record);
    expect(result.kind).toBe('items-failed');
  });

  it('refuses an item the core will not hash, such as one aimed at the vault itself', async () => {
    const reader = chain({
      queueLogs: () => Promise.resolve([logOf(5n), logOf(6n, { to: other })]),
    });
    expect((await loadQueue(deps(reader, down), record)).kind).toBe('items-failed');
  });

  it('is unavailable when the chain state cannot be read', async () => {
    const broken = fakeReader('https://b.example');
    expect((await loadQueue(deps(broken, down), record)).kind).toBe('unavailable');
  });

  it('shows at most 500 items from the head of the queue', async () => {
    const reader = chain({
      call: (_to, data) => {
        const { functionName, nonce } = decodeDelayCall(data);
        if (functionName === 'queueNonce') return Promise.resolve(word(1_000n));
        if (functionName === 'txNonce') return Promise.resolve(word(0n));
        if (functionName === 'txHash') return Promise.resolve(hashOf(nonce));
        return Promise.resolve(word(functionName === 'txCreatedAt' ? 1_000_000n : 172_800n));
      },
      queueLogs: () =>
        Promise.resolve(Array.from({ length: 1000 }, (_, index) => logOf(BigInt(index)))),
    });
    const result = await loadQueue(deps(reader, down), { ...record, queuedHere: [] });
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.items).toHaveLength(500);
    expect(result.truncated).toBe(true);
    expect(encodeFunctionData({ abi: delayAbi, functionName: 'txNonce' })).toMatch(/^0x/);
  });
});

describe('loadQueue history', () => {
  const allLogs = () =>
    Promise.resolve(Array.from({ length: 7 }, (_, index) => logOf(BigInt(index))));
  const ran = (count: number): ModuleExecutionLog[] =>
    Array.from({ length: count }, (_, index) => ({
      transactionHash: `0x${(index + 1).toString(16).padStart(64, 'a')}`,
      blockNumber: 300n,
      logIndex: index,
    }));

  it('lists the items below the counter as cancelled when the Safe never ran the Delay', async () => {
    const reader = chain({ queueLogs: allLogs, moduleExecutions: () => Promise.resolve([]) });
    const result = await loadQueue(deps(reader, down), record);
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.items.map((item) => item.nonce)).toEqual([5n, 6n]);
    expect(result.closed.map((item) => [item.nonce, item.status])).toEqual([
      [4n, 'cancelled'],
      [3n, 'cancelled'],
      [2n, 'cancelled'],
      [1n, 'cancelled'],
      [0n, 'cancelled'],
    ]);
    expect(result.historyComplete).toBe(true);
    expect(result.closed[0]).toMatchObject({ fields: { value: 4n }, foreign: true });
  });

  it('asks again only for the history after the items whose outcome it already knows', async () => {
    const asked: bigint[] = [];
    const scans: bigint[] = [];
    const reader = chain({
      queueLogs: (_delay, from) => {
        scans.push(from);
        return allLogs();
      },
      moduleExecutions: () => Promise.resolve([]),
    });
    const vaultQueue = (query: unknown) => {
      asked.push((query as { fromNonce: bigint }).fromNonce);
      return down();
    };
    const memory = emptyQueueMemory();
    const first = await loadQueue({ ...deps(reader, vaultQueue), memory }, record);
    const scansBefore = scans.length;
    const second = await loadQueue({ ...deps(reader, vaultQueue), memory }, record);
    if (first.kind !== 'ok' || second.kind !== 'ok') throw new Error('expected a queue');
    expect(asked).toEqual([0n, 5n]);
    expect(second.closed).toEqual(first.closed);
    expect(second.items.map((item) => item.nonce)).toEqual([5n, 6n]);
    // The waiting items are still read from the chain each time.
    expect(scans.length).toBeGreaterThan(scansBefore);
  });

  it('hands over the waiting items before it proves the past ones', async () => {
    const executions = Promise.withResolvers<ModuleExecutionLog[]>();
    const reader = chain({ queueLogs: allLogs, moduleExecutions: () => executions.promise });
    const early: QueueLoad[] = [];
    const reading = loadQueue(deps(reader, down), record, (load) => early.push(load));
    while (early.length === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    const first = early[0];
    if (first?.kind !== 'ok') throw new Error('expected the waiting items');
    expect(first.items.map((item) => item.nonce)).toEqual([5n, 6n]);
    expect(first.closed).toEqual([]);
    expect(first.historyComplete).toBe(false);
    executions.resolve([]);
    const done = await reading;
    if (done.kind !== 'ok') throw new Error('expected a queue');
    expect(done.closed).toHaveLength(5);
    expect(early).toHaveLength(1);
  });

  it('hands the waiting items to a screen that joins a read already under way', async () => {
    const executions = Promise.withResolvers<ModuleExecutionLog[]>();
    const reader = chain({ queueLogs: allLogs, moduleExecutions: () => executions.promise });
    const shared = { ...deps(reader, down), memory: emptyQueueMemory() };
    const first = loadQueue(shared, record);
    const early: QueueLoad[] = [];
    while (shared.memory.reading.size === 0) await new Promise((r) => setTimeout(r, 0));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = loadQueue(shared, record, (load) => early.push(load));
    while (early.length === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    executions.resolve([]);
    expect(await second).toBe(await first);
  });

  it('hands over an empty list before asking the server when nothing is waiting', async () => {
    const reader = chain({
      call: (_to, data) =>
        Promise.resolve(word(decodeDelayCall(data).functionName.endsWith('Nonce') ? 0n : 100n)),
    });
    const answer = Promise.withResolvers<unknown>();
    const early: QueueLoad[] = [];
    const reading = loadQueue(
      deps(reader, () => answer.promise),
      record,
      (load) => early.push(load),
    );
    while (early.length === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(early[0]).toMatchObject({ kind: 'ok', items: [], historyComplete: true });
    answer.resolve({ ok: false, reason: 'unavailable' });
    await reading;
  });

  it('hands over an empty list before scanning logs for past items', async () => {
    let scanned = 0;
    const reader = chain({
      call: (_to, data) => {
        const { functionName } = decodeDelayCall(data);
        return Promise.resolve(word(functionName.endsWith('Nonce') ? 3n : 100n));
      },
      queueLogs: () => {
        scanned += 1;
        return new Promise(() => undefined);
      },
    });
    const early: number[] = [];
    void loadQueue(deps(reader, down), record, () => early.push(scanned));
    while (early.length === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(early).toEqual([0]);
  });

  it('does not pass on an earlier list to a late joiner when the counters cannot be read', async () => {
    const executions = Promise.withResolvers<ModuleExecutionLog[]>();
    const reader = chain({ queueLogs: allLogs, moduleExecutions: () => executions.promise });
    const shared = { ...deps(reader, down), memory: emptyQueueMemory() };
    const early: QueueLoad[] = [];
    const first = loadQueue(shared, record, (load) => early.push(load));
    while (early.length === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    const blind = chain({ call: () => Promise.reject(new Error('down')) });
    const late: QueueLoad[] = [];
    const second = await loadQueue({ ...shared, pair: [blind, blind] }, record, (load) =>
      late.push(load),
    );
    expect(second).toEqual({ kind: 'unavailable' });
    expect(late).toEqual([]);
    executions.resolve([]);
    await first;
  });

  it('shares one read between screens that ask for the same vault at once', async () => {
    let asked = 0;
    const reader = chain({ queueLogs: allLogs, moduleExecutions: () => Promise.resolve([]) });
    const vaultQueue = () => {
      asked += 1;
      return down();
    };
    const shared = { ...deps(reader, vaultQueue), memory: emptyQueueMemory() };
    const [a, b] = await Promise.all([loadQueue(shared, record), loadQueue(shared, record)]);
    expect(asked).toBe(1);
    expect(b).toBe(a);
    await loadQueue(shared, record);
    expect(asked).toBe(2);
  });

  it('lists them as executed when the Safe ran the Delay once for each', async () => {
    const reader = chain({ queueLogs: allLogs, moduleExecutions: () => Promise.resolve(ran(5)) });
    const result = await loadQueue(deps(reader, down), record);
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.closed.map((item) => item.status)).toEqual(Array(5).fill('executed'));
  });

  it('never calls an item executed when the executions cannot be read', async () => {
    const reader = chain({ queueLogs: allLogs });
    const result = await loadQueue(deps(reader, down), record);
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.closed.map((item) => item.status)).toEqual(Array(5).fill('unknown'));
  });

  it('leaves out an item it cannot prove and says the history is not complete', async () => {
    const reader = chain({
      queueLogs: () => Promise.resolve([0, 1, 3, 4, 5, 6].map((index) => logOf(BigInt(index)))),
      moduleExecutions: () => Promise.resolve([]),
    });
    const result = await loadQueue(deps(reader, down), record);
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.closed.map((item) => item.nonce)).toEqual([4n, 3n, 1n, 0n]);
    expect(result.historyComplete).toBe(false);
  });

  it('keeps showing the waiting items when the server list has no history', async () => {
    const reader = chain({ moduleExecutions: () => Promise.resolve([]) });
    const result = await loadQueue(
      deps(reader, ok(page([serverItem(5n), serverItem(6n)]))),
      record,
    );
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.items).toHaveLength(2);
    expect(result.closed).toEqual([]);
    expect(result.historyComplete).toBe(false);
  });

  it('shows history for a vault with nothing waiting', async () => {
    const reader = chain({
      call: (_to, data) => {
        const { functionName } = decodeFunctionData({ abi: delayAbi, data });
        if (functionName === 'txCooldown') return Promise.resolve(word(172_800n));
        if (functionName === 'txExpiration') return Promise.resolve(word(604_800n));
        if (functionName === 'txCreatedAt') return Promise.resolve(word(1_000_000n));
        if (functionName === 'txHash') {
          const { args } = decodeFunctionData({ abi: delayAbi, data });
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          return Promise.resolve(hashOf(args?.[0] ?? 0n));
        }
        return Promise.resolve(word(2n));
      },
      queueLogs: () => Promise.resolve([logOf(0n), logOf(1n)]),
      moduleExecutions: () => Promise.resolve([]),
    });
    const result = await loadQueue(deps(reader, down), record);
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.items).toEqual([]);
    expect(result.closed.map((item) => [item.nonce, item.status])).toEqual([
      [1n, 'cancelled'],
      [0n, 'cancelled'],
    ]);
  });

  it('still proves an empty queue from the counters when no list of past items can be read', async () => {
    const reader = chain({
      call: (_to, data) => {
        const { functionName } = decodeFunctionData({ abi: delayAbi, data });
        if (functionName === 'txCooldown') return Promise.resolve(word(172_800n));
        if (functionName === 'txExpiration') return Promise.resolve(word(604_800n));
        return Promise.resolve(word(2n));
      },
      queueLogs: () => Promise.reject(new Error('range too large')),
    });
    const result = await loadQueue(deps(reader, down), record);
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.items).toEqual([]);
    expect(result.closed).toEqual([]);
    expect(result.historyComplete).toBe(false);
  });

  it('shares the 500 with the waiting items and takes the newest history', async () => {
    const reader = chain({
      call: (_to, data) => {
        const decoded = decodeFunctionData({ abi: delayAbi, data });
        // no-arg calls decode without args
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        const nonce = decoded.args?.[0] ?? 0n;
        if (decoded.functionName === 'queueNonce') return Promise.resolve(word(1_000n));
        if (decoded.functionName === 'txNonce') return Promise.resolve(word(800n));
        if (decoded.functionName === 'txHash') return Promise.resolve(hashOf(nonce));
        return Promise.resolve(
          word(decoded.functionName === 'txCreatedAt' ? 1_000_000n : 172_800n),
        );
      },
      queueLogs: () =>
        Promise.resolve(Array.from({ length: 1000 }, (_, index) => logOf(BigInt(index)))),
      moduleExecutions: () => Promise.resolve([]),
    });
    const result = await loadQueue(deps(reader, down), { ...record, queuedHere: [] });
    if (result.kind !== 'ok') throw new Error('expected a queue');
    expect(result.items).toHaveLength(200);
    expect(result.closed).toHaveLength(300);
    expect(result.closed[0]?.nonce).toBe(799n);
    expect(result.closed[299]?.nonce).toBe(500n);
  });
});

describe('keepReadable', () => {
  const state = {
    txNonce: 1n,
    queueNonce: 2n,
    cooldown: 10n,
    expiration: 20n,
    headTimestamp: 5n,
  };
  const shown: QueueLoad = {
    kind: 'ok',
    state,
    items: [],
    source: 'chain',
    serverIgnored: false,
    truncated: false,
    closed: [],
    historyComplete: true,
  };

  it('keeps the list on screen when a later read fails', () => {
    expect(keepReadable(shown, { kind: 'unavailable' })).toBe(shown);
    expect(keepReadable(shown, { kind: 'items-failed', state })).toBe(shown);
  });

  it('shows a failed read whose counters moved, so a new withdrawal is not hidden', () => {
    const moved: QueueLoad = { kind: 'items-failed', state: { ...state, queueNonce: 3n } };
    expect(keepReadable(shown, moved)).toBe(moved);
    const done: QueueLoad = { kind: 'items-failed', state: { ...state, txNonce: 2n } };
    expect(keepReadable(shown, done)).toBe(done);
  });

  it('shows a failed read when nothing was read before, and any full read', () => {
    expect(keepReadable(null, { kind: 'unavailable' })).toEqual({ kind: 'unavailable' });
    const failed: QueueLoad = { kind: 'items-failed', state };
    expect(keepReadable(failed, { kind: 'unavailable' })).toEqual({ kind: 'unavailable' });
    const next: QueueLoad = { ...shown, state: { ...state, txNonce: 2n } };
    expect(keepReadable(shown, next)).toBe(next);
  });
});

describe('loadQueue log scan bounds', () => {
  const logs = (): Promise<QueueLog[]> => Promise.resolve([logOf(5n), logOf(6n)]);

  it('does not scan a range too long to cover, and fails closed', async () => {
    let asked = 0;
    const reader = chain(
      {
        head: () =>
          Promise.resolve({ number: 40_000_000n, timestamp: 1_300_000n, baseFeePerGas: 1n }),
        queueLogs: () => {
          asked += 1;
          return logs();
        },
      },
      1_300_000n,
    );
    const result = await loadQueue(deps(reader, down), { ...record, createdBlock: 0n });
    expect(asked).toBe(0);
    expect(result.kind).toBe('items-failed');
  });

  it('looks the start up once, only for a scan, and scans from there', async () => {
    const froms: bigint[] = [];
    const reader = chain({
      head: () =>
        Promise.resolve({ number: 40_000_000n, timestamp: 1_300_000n, baseFeePerGas: 1n }),
      queueLogs: (_delay, from) => {
        froms.push(from);
        return logs();
      },
    });
    const creationBlock = jest.fn(() => Promise.resolve<bigint | null>(39_990_000n));
    const result = await loadQueue(
      { ...deps(reader, down), creationBlock },
      { ...record, createdBlock: 0n },
    );
    expect(result.kind).toBe('ok');
    expect(creationBlock).toHaveBeenCalledTimes(1);
    expect(froms[0]).toBe(39_990_000n);
  });
});
