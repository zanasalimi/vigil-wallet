import { fakeReader } from '../../test/fakes/reader';
import {
  headTolerance,
  readBalance,
  readCode,
  readFees,
  readNonce,
  readTokenBalances,
  type Reading,
} from './crossCheck';

const account = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const head = (number: bigint, timestamp: bigint, baseFee = 10n) => ({
  number,
  timestamp,
  baseFeePerGas: baseFee,
});

describe('readBalance', () => {
  it('reads both sources at the same block and agrees when they match', async () => {
    const seen: bigint[] = [];
    const reader = (url: string, newest: bigint) =>
      fakeReader(url, {
        head: () => Promise.resolve(head(newest, 100n)),
        balance: (_address, block) => {
          seen.push(block);
          return Promise.resolve(5n);
        },
      });
    const result = await readBalance([reader('a', 120n), reader('b', 118n)], account);
    expect(result).toEqual<Reading<bigint>>({ kind: 'agree', value: 5n, blockNumber: 118n });
    expect(seen).toEqual([118n, 118n]);
  });

  it('reports disagreement and keeps the lower amount (attack N4)', async () => {
    const inflated = fakeReader('a', {
      head: () => Promise.resolve(head(100n, 100n)),
      balance: () => Promise.resolve(10n ** 20n),
    });
    const honest = fakeReader('b', {
      head: () => Promise.resolve(head(100n, 100n)),
      balance: () => Promise.resolve(7n),
    });
    expect(await readBalance([inflated, honest], account)).toEqual({
      kind: 'disagree',
      value: 7n,
      blockNumber: 100n,
    });
  });

  it('falls back to one source and says so when the other fails', async () => {
    const good = fakeReader('a', {
      head: () => Promise.resolve(head(100n, 100n)),
      balance: () => Promise.resolve(3n),
    });
    const bad = fakeReader('b');
    expect(await readBalance([good, bad], account)).toEqual({
      kind: 'single',
      value: 3n,
      blockNumber: 100n,
    });
  });

  it('is unavailable when every source fails', async () => {
    expect(await readBalance([fakeReader('a'), fakeReader('b')], account)).toEqual({
      kind: 'unavailable',
    });
  });
});

describe('readNonce', () => {
  it('returns the pending count when both sources agree', async () => {
    const reader = (url: string) =>
      fakeReader(url, {
        transactionCount: (_address, tag) => {
          expect(tag).toBe('pending');
          return Promise.resolve(41);
        },
      });
    expect(await readNonce([reader('a'), reader('b')], account)).toEqual({
      kind: 'agree',
      value: 41,
    });
  });

  it('has no answer when the sources differ, so one of them cannot move the nonce', async () => {
    const honest = fakeReader('a', { transactionCount: () => Promise.resolve(5) });
    const inflated = fakeReader('b', { transactionCount: () => Promise.resolve(1_000) });
    expect(await readNonce([honest, inflated], account)).toEqual({ kind: 'sources-disagree' });
    expect(await readNonce([inflated, honest], account)).toEqual({ kind: 'sources-disagree' });
  });

  it('refuses to answer from one source, because the nonce gates signing', async () => {
    const good = fakeReader('a', { transactionCount: () => Promise.resolve(1) });
    expect(await readNonce([good, fakeReader('b')], account)).toEqual({ kind: 'unavailable' });
  });
});

describe('readCode', () => {
  it('compares code from both sources', async () => {
    const same = (url: string) => fakeReader(url, { code: () => Promise.resolve('0x6001') });
    expect(await readCode([same('a'), same('b')], account)).toEqual({
      kind: 'agree',
      value: '0x6001',
    });
    const other = fakeReader('b', { code: () => Promise.resolve('0x') });
    expect((await readCode([same('a'), other], account)).kind).toBe('disagree');
  });
});

describe('readFees', () => {
  const reader = (url: string, newest: bigint, time: bigint, tip: bigint, base: bigint) =>
    fakeReader(url, {
      head: () => Promise.resolve(head(newest, time, base)),
      priorityFee: () => Promise.resolve(tip),
    });

  it('takes the lower base fee and priority fee, with the newer head for block and time', async () => {
    const result = await readFees([
      reader('a', 10n, 1000n, 30n, 100n),
      reader('b', 11n, 1001n, 31n, 110n),
    ]);
    expect(result).toEqual({
      kind: 'agree',
      value: { baseFee: 100n, priorityFee: 30n, headTimestamp: 1001n },
      blockNumber: 11n,
    });
  });

  it('does not let a one-block-newer head raise the base fee or the tip', async () => {
    const result = await readFees([
      reader('a', 100n, 1000n, 1n, 10n),
      reader('b', 101n, 1000n, 1_000_000n, 500n),
    ]);
    expect(result).toMatchObject({ kind: 'disagree', value: { baseFee: 10n, priorityFee: 1n } });
  });

  it.each([
    [127n, 'agree'],
    [128n, 'disagree'],
  ])('allows two full blocks of base-fee growth: 100 against %s is %s', async (other, kind) => {
    const result = await readFees([
      reader('a', 10n, 1000n, 1n, other),
      reader('b', 10n, 1000n, 1n, 100n),
    ]);
    expect(result.kind).toBe(kind);
  });

  it.each([
    [127n, 'agree'],
    [128n, 'disagree'],
  ])('bounds the tip like the base fee: 100 against %s is %s', async (other, kind) => {
    const result = await readFees([
      reader('a', 10n, 1000n, other, 7n),
      reader('b', 10n, 1000n, 100n, 7n),
    ]);
    expect(result.kind).toBe(kind);
  });

  it('flags a zero tip against a priced one, and accepts two zero tips', async () => {
    const zero = reader('a', 10n, 1000n, 0n, 7n);
    expect((await readFees([zero, reader('b', 10n, 1000n, 5n, 7n)])).kind).toBe('disagree');
    expect((await readFees([zero, reader('b', 10n, 1000n, 0n, 7n)])).kind).toBe('agree');
  });

  it('judges lag by time, not block count, so a fast chain is not flagged', async () => {
    const result = await readFees([
      reader('a', 100n, 1000n, 1n, 7n),
      reader('b', 180n, 1020n, 1n, 7n),
    ]);
    expect(result.kind).toBe('agree');
  });

  it('is unavailable when a head carries no base fee', async () => {
    const without = fakeReader('b', {
      head: () => Promise.resolve({ number: 10n, timestamp: 1000n, baseFeePerGas: null }),
      priorityFee: () => Promise.resolve(1n),
    });
    expect(await readFees([reader('a', 10n, 1000n, 1n, 7n), without])).toEqual({
      kind: 'unavailable',
    });
  });

  it('flags heads that are further apart than the tolerance', async () => {
    const result = await readFees([
      reader('a', 10n, 1000n, 1n, 7n),
      reader('b', 10n, 1000n + BigInt(headTolerance) + 1n, 1n, 7n),
    ]);
    expect(result.kind).toBe('disagree');
  });
});

describe('readTokenBalances', () => {
  const tokenA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
  const tokenB = '0x4200000000000000000000000000000000000006';

  it('keeps the lower answer per token and null where neither source answered', async () => {
    const high = fakeReader('a', { tokenBalances: () => Promise.resolve([9n, null]) });
    const low = fakeReader('b', { tokenBalances: () => Promise.resolve([4n, null]) });
    expect(await readTokenBalances([high, low], account, [tokenA, tokenB], 100n)).toEqual([
      4n,
      null,
    ]);
  });

  it('uses the one source that answers and gives null when both fail', async () => {
    const good = fakeReader('a', { tokenBalances: () => Promise.resolve([7n]) });
    const bad = fakeReader('b');
    expect(await readTokenBalances([good, bad], account, [tokenA], 100n)).toEqual([7n]);
    expect(await readTokenBalances([bad, bad], account, [tokenA], 100n)).toEqual([null]);
  });

  it('asks nothing when there are no tokens', async () => {
    const bad = fakeReader('b');
    expect(await readTokenBalances([bad, bad], account, [], 100n)).toEqual([]);
  });
});
