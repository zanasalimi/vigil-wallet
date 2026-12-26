import type { ChainReader } from '../rpc/reader';
import { accessWith } from '../../test/fakes/services';
import { fakeReader } from '../../test/fakes/reader';
import { agreedCalls, readGuardianFee, usedOnChain, vaultPair } from './chain';

const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;

function reader(url: string, extra: Partial<ChainReader> = {}): ChainReader {
  return fakeReader(url, {
    head: () => Promise.resolve({ number: 10n, timestamp: 100n, baseFeePerGas: 1_000n }),
    priorityFee: () => Promise.resolve(100n),
    balance: () => Promise.resolve(0n),
    transactionCount: () => Promise.resolve(0),
    ...extra,
  });
}

describe('agreedCalls', () => {
  it('returns the answers when both sources agree, prefixing the call data', async () => {
    const seen: string[] = [];
    const call = (_to: string, data: string) => {
      seen.push(data);
      return Promise.resolve('0xAB' as const);
    };
    const pair = [reader('a', { call }), reader('b', { call })] as const;
    expect(await agreedCalls(pair, [{ to: address(1), data: '1234' }])).toEqual(['0xab']);
    expect(seen).toEqual(['0x1234', '0x1234']);
  });

  it('gives no answer when the sources differ or one fails', async () => {
    const differ = [
      reader('a', { call: () => Promise.resolve('0x01') }),
      reader('b', { call: () => Promise.resolve('0x02') }),
    ] as const;
    expect(await agreedCalls(differ, [{ to: address(1), data: '' }])).toBeNull();
    const broken = [
      reader('a', { call: () => Promise.resolve('0x01') }),
      reader('b', { call: () => Promise.reject(new Error('down')) }),
    ] as const;
    expect(await agreedCalls(broken, [{ to: address(1), data: '' }])).toBeNull();
  });
});

describe('usedOnChain', () => {
  it('marks a key used when it has a nonce or a balance', async () => {
    const keys = [address(1), address(2), address(3)];
    const nonceFor = (a: string) => Promise.resolve(a === keys[0] ? 3 : 0);
    const balanceFor = (a: string) => Promise.resolve(a === keys[1] ? 5n : 0n);
    const make = (url: string) => reader(url, { transactionCount: nonceFor, balance: balanceFor });
    expect(await usedOnChain(() => [make('a'), make('b')], keys, new Set())).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('fails closed when a key cannot be judged', async () => {
    const down = reader('b', { balance: () => Promise.reject(new Error('down')) });
    expect(await usedOnChain(() => [reader('a'), down], [address(1)], new Set())).toBeNull();
    expect(await usedOnChain(() => null, [address(1)], new Set())).toBeNull();
  });

  it('stops at the first key free on chain and in the book, counting the rest as used', async () => {
    const keys = [address(1), address(2), address(3), address(4)];
    const asked: string[] = [];
    const nonceFor = (a: string) => {
      asked.push(a);
      return Promise.resolve(a === keys[0] ? 1 : 0);
    };
    const make = (url: string) => reader(url, { transactionCount: nonceFor });
    const used = await usedOnChain(() => [make('a'), make('b')], keys, new Set([1]));
    expect(used).toEqual([true, true, false, true]);
    expect(new Set(asked)).toEqual(new Set([keys[0], keys[2]]));
  });

  it('asks another pair of sources when one turns a read away', async () => {
    const limited = reader('b', { balance: () => Promise.reject(new Error('429')) });
    const pairs = [[reader('a'), limited] as const, [reader('a'), reader('c')] as const];
    let asked = 0;
    const next = () => pairs[Math.min(asked++, 1)] ?? null;
    expect(await usedOnChain(next, [address(1)], new Set())).toEqual([false]);
    expect(asked).toBe(2);
  });
});

describe('readGuardianFee', () => {
  it('builds the fee from two sources', async () => {
    const result = await readGuardianFee(
      [reader('a'), reader('b')],
      address(9) as `0x${string}`,
      150_000n,
    );
    if (result === null || result === 'sources-disagree') throw new Error('no fee');
    expect(result.fee).toEqual({
      nonce: '0',
      maxFeePerGas: '2100',
      maxPriorityFeePerGas: '100',
      gasLimit: '150000',
    });
    expect(result.balance).toBe(0n);
  });

  it('gives nothing when only one source answers', async () => {
    const down = reader('b', { transactionCount: () => Promise.reject(new Error('down')) });
    expect(await readGuardianFee([reader('a'), down], address(9) as `0x${string}`, 1n)).toBeNull();
  });
});

describe('vaultPair', () => {
  it('is the signing pair of the vault network, or null without one', () => {
    expect(vaultPair(accessWith([]))).toBeNull();
    expect(vaultPair(accessWith([reader('a'), reader('b')]))).not.toBeNull();
  });
});
