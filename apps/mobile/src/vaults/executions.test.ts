import { encodeFunctionData, parseAbi, type Hex } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import type { ChainReader, ModuleExecutionLog } from '../rpc/reader';
import { readClosures, settleByHash } from './executions';
import type { VaultRecord } from './types';

const safe = '0x1111111111111111111111111111111111111111';
const delay = '0x2222222222222222222222222222222222222222';
const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const hashOf = (nonce: bigint): Hex => `0x${nonce.toString(16).padStart(64, '0')}`;
const txOf = (n: number): Hex => `0x${n.toString(16).padStart(64, 'a')}`;

const record = {
  config: { chainId: 84532, safe, delay },
  createdBlock: 100n,
} as unknown as VaultRecord;

// The fake core hashes an item to the hash its value encodes.
const core = { itemHash: (item: { value: bigint }): Hex | null => hashOf(item.value) };
const slot = (nonce: bigint) => ({ nonce, txHash: hashOf(nonce) });
const logAt = (n: number): ModuleExecutionLog => ({
  transactionHash: txOf(n),
  blockNumber: 200n + BigInt(n),
  logIndex: 0,
});
const executeAbi = parseAbi([
  'function executeNextTx(address to, uint256 value, bytes data, uint8 operation)',
]);
const runOf = (value: bigint): Hex =>
  encodeFunctionData({
    abi: executeAbi,
    functionName: 'executeNextTx',
    args: [owner, value, '0x', 0],
  });

function pairOf(overrides: Partial<ChainReader>): ChainReader[] {
  const reader = fakeReader('https://a.example', overrides);
  return [reader, reader];
}
const depsFor = (overrides: Partial<ChainReader>) => ({
  pair: pairOf(overrides) as unknown as readonly [ChainReader, ChainReader],
  core,
});

describe('settleByHash', () => {
  it('calls an item executed when a run carried its call, and cancelled when none did', () => {
    const result = settleByHash([slot(1n), slot(2n)], [hashOf(1n)]);
    expect(result.get(1n)).toBe('executed');
    expect(result.get(2n)).toBe('cancelled');
  });

  it('settles identical items only when all of them ran or none did', () => {
    const twin = { nonce: 9n, txHash: hashOf(1n) };
    expect(settleByHash([slot(1n), twin], [hashOf(1n)]).get(1n)).toBe('unknown');
    expect(settleByHash([slot(1n), twin], [hashOf(1n), hashOf(1n)]).get(9n)).toBe('executed');
    expect(settleByHash([slot(1n), twin], []).get(9n)).toBe('cancelled');
  });

  it('does not call an item executed when more ran than the window holds', () => {
    expect(settleByHash([slot(1n)], [hashOf(1n), hashOf(1n)]).get(1n)).toBe('unknown');
  });
});

describe('readClosures', () => {
  const run = (overrides: Partial<ChainReader>, txNonce: bigint, slots = [slot(0n), slot(1n)]) =>
    readClosures(depsFor(overrides), record, 150n, txNonce, slots);

  it('says every closed item was cancelled when the Safe never ran the Delay', async () => {
    const result = await run({ moduleExecutions: () => Promise.resolve([]) }, 2n);
    expect([...result.values()]).toEqual(['cancelled', 'cancelled']);
  });

  it('says every closed item ran when there is one run for each of them', async () => {
    const result = await run({ moduleExecutions: () => Promise.resolve([logAt(1), logAt(2)]) }, 2n);
    expect([...result.values()]).toEqual(['executed', 'executed']);
  });

  it('never calls anything executed when there are more runs than closed items', async () => {
    const result = await run(
      { moduleExecutions: () => Promise.resolve([logAt(1), logAt(2), logAt(3)]) },
      2n,
    );
    expect([...result.values()]).toEqual(['unknown', 'unknown']);
  });

  it('reads what each run carried when some items ran and some were cancelled', async () => {
    const result = await run(
      {
        moduleExecutions: () => Promise.resolve([logAt(1)]),
        transactionCall: () => Promise.resolve({ to: delay, input: runOf(1n) }),
      },
      2n,
    );
    expect(result.get(0n)).toBe('cancelled');
    expect(result.get(1n)).toBe('executed');
  });

  it('leaves it unknown when a run went through something other than the Delay', async () => {
    const result = await run(
      {
        moduleExecutions: () => Promise.resolve([logAt(1)]),
        transactionCall: () => Promise.resolve({ to: owner, input: runOf(1n) }),
      },
      2n,
    );
    expect([...result.values()]).toEqual(['unknown', 'unknown']);
  });

  it('leaves it unknown when the transaction cannot be found', async () => {
    const result = await run(
      {
        moduleExecutions: () => Promise.resolve([logAt(1)]),
        transactionCall: () => Promise.resolve(null),
      },
      2n,
    );
    expect([...result.values()]).toEqual(['unknown', 'unknown']);
  });

  it('leaves it unknown when the two sources disagree', async () => {
    const [first, second] = [
      fakeReader('https://a.example', { moduleExecutions: () => Promise.resolve([]) }),
      fakeReader('https://b.example', { moduleExecutions: () => Promise.resolve([logAt(1)]) }),
    ] as const;
    const result = await readClosures({ pair: [first, second], core }, record, 150n, 2n, [
      slot(0n),
      slot(1n),
    ]);
    expect([...result.values()]).toEqual(['unknown', 'unknown']);
  });

  it('leaves it unknown when the log read fails', async () => {
    const result = await run({}, 2n);
    expect([...result.values()]).toEqual(['unknown', 'unknown']);
  });

  it('asks for the chunks of a long range together, and keeps them in chain order', async () => {
    const long = { ...record, createdBlock: 0n };
    let inFlight = 0;
    let most = 0;
    const result = await readClosures(
      depsFor({
        moduleExecutions: async (_safe, _module, from) => {
          inFlight += 1;
          most = Math.max(most, inFlight);
          // The first chunk answers last, so an answer in arrival order would be out of order.
          await new Promise((resolve) => setTimeout(resolve, from === 0n ? 20 : 1));
          inFlight -= 1;
          return from === 0n ? [logAt(1)] : from === 10_000n ? [logAt(2)] : [];
        },
      }),
      long,
      29_999n,
      2n,
      [slot(0n), slot(1n)],
    );
    // Both nodes are read side by side, so one chunk at a time would be two in flight.
    expect(most).toBeGreaterThan(2);
    expect([...result.values()]).toEqual(['executed', 'executed']);
  });

  it('gives up on a range too long to cover', async () => {
    const far = { ...record, createdBlock: 0n };
    const result = await readClosures(
      depsFor({ moduleExecutions: () => Promise.resolve([]) }),
      far,
      4_000_000n,
      2n,
      [slot(0n)],
    );
    expect(result.get(0n)).toBe('unknown');
  });
});
