import type { Address, Hex } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import type { ChainReader } from '../rpc/reader';
import { findCreationBlock } from './creationBlock';

const safe: Address = '0x1111111111111111111111111111111111111111';

/** A chain where the contract appears at `created` and every later block has code. */
function chain(created: bigint, head: bigint, onCall?: (block: bigint) => void): ChainReader {
  return fakeReader('https://a.example', {
    head: () => Promise.resolve({ number: head, timestamp: 0n, baseFeePerGas: null }),
    codeAt: (_address, block) => {
      onCall?.(block);
      return Promise.resolve<Hex>(block >= created ? '0x6001' : '0x');
    },
  });
}

describe('findCreationBlock', () => {
  it.each([0n, 1n, 57n, 4_999n, 5_000n])('finds block %s', async (created) => {
    const pair = [chain(created, 5_000n), chain(created, 5_000n)] as const;
    await expect(findCreationBlock(pair, safe)).resolves.toBe(created);
  });

  it('needs few round trips even for a very long chain', async () => {
    let rounds = 0;
    let reads = 0;
    let pending = 0;
    const head = 40_000_000n;
    const slow = fakeReader('https://a.example', {
      head: () => Promise.resolve({ number: head, timestamp: 0n, baseFeePerGas: null }),
      codeAt: (_address, block) => {
        if (pending === 0) rounds += 1;
        pending += 1;
        reads += 1;
        return Promise.resolve().then(() => {
          pending -= 1;
          return block >= 31_000_000n ? '0x6001' : '0x';
        });
      },
    });
    const pair = [slow, chain(31_000_000n, head)] as const;
    await expect(findCreationBlock(pair, safe)).resolves.toBe(31_000_000n);
    // The head, one round of probes per fifth of the range, and the block before the answer.
    expect(rounds).toBeLessThanOrEqual(14);
    expect(reads).toBeLessThanOrEqual(60);
  });

  it('is null when the contract has no code at the head', async () => {
    const pair = [chain(10n, 5n), chain(10n, 5n)] as const;
    await expect(findCreationBlock(pair, safe)).resolves.toBeNull();
  });

  const pruned = fakeReader('https://b.example', {
    head: () => Promise.resolve({ number: 100n, timestamp: 0n, baseFeePerGas: null }),
    codeAt: (_address, block) =>
      block < 100n ? Promise.reject(new Error('missing trie node')) : Promise.resolve('0x6001'),
  });

  it('takes the other source when one has pruned the old state', async () => {
    await expect(findCreationBlock([chain(5n, 100n), pruned], safe)).resolves.toBe(5n);
    await expect(findCreationBlock([pruned, chain(5n, 100n)], safe)).resolves.toBe(5n);
  });

  /** A source that only keeps state from block 50 on. */
  const recent = (created: bigint): ChainReader =>
    fakeReader('https://d.example', {
      head: () => Promise.resolve({ number: 100n, timestamp: 0n, baseFeePerGas: null }),
      codeAt: (_address, block) =>
        block < 50n
          ? Promise.reject(new Error('pruned history unavailable'))
          : Promise.resolve(block >= created ? '0x6001' : '0x'),
    });
  const down = fakeReader('https://c.example');

  it('finds a contract made after the oldest state a pruned source keeps', async () => {
    await expect(findCreationBlock([recent(70n), down], safe)).resolves.toBe(70n);
    await expect(findCreationBlock([recent(51n), down], safe)).resolves.toBe(51n);
  });

  it('is null when a pruned source cannot see the block before the contract', async () => {
    await expect(findCreationBlock([recent(30n), down], safe)).resolves.toBeNull();
    await expect(findCreationBlock([recent(50n), down], safe)).resolves.toBeNull();
  });

  it('is null when both sources have pruned the old state', async () => {
    await expect(findCreationBlock([pruned, pruned], safe)).resolves.toBeNull();
  });

  it('takes the earlier block when the two sources disagree, so no item can be skipped', async () => {
    const pair = [chain(80n, 100n), chain(20n, 100n)] as const;
    await expect(findCreationBlock(pair, safe)).resolves.toBe(20n);
  });

  it('is null when the head cannot be read', async () => {
    const down = fakeReader('https://c.example');
    await expect(findCreationBlock([down, down], safe)).resolves.toBeNull();
  });

  describe('requests', () => {
    const head = 40_000_000n;
    const created = 31_000_000n;
    function counted(at: bigint) {
      const meter = { reads: 0, rounds: 0, pending: 0 };
      const reader = fakeReader('https://m.example', {
        head: () => Promise.resolve({ number: head, timestamp: 0n, baseFeePerGas: null }),
        codeAt: (_address, block) => {
          if (meter.pending === 0) meter.rounds += 1;
          meter.pending += 1;
          meter.reads += 1;
          return Promise.resolve().then(() => {
            meter.pending -= 1;
            return block >= at ? '0x6001' : '0x';
          });
        },
      });
      return { meter, reader };
    }

    // Bisecting both sources took about 90 reads for this chain.
    it('searches one source and only confirms the answer on the other', async () => {
      const first = counted(created);
      const second = counted(created);
      await expect(findCreationBlock([first.reader, second.reader], safe)).resolves.toBe(created);
      expect(second.meter.reads).toBe(2);
      expect(first.meter.reads + second.meter.reads).toBeLessThanOrEqual(50);
    });

    it('searches the second source in full when it has code before the answer', async () => {
      const first = counted(created);
      const second = counted(created - 5_000n);
      await expect(findCreationBlock([first.reader, second.reader], safe)).resolves.toBe(
        created - 5_000n,
      );
    });

    it('keeps the first answer when the second source sees the code later', async () => {
      const first = counted(created);
      const second = counted(created + 7n);
      await expect(findCreationBlock([first.reader, second.reader], safe)).resolves.toBe(created);
      expect(second.meter.reads).toBe(2);
    });
  });
});
