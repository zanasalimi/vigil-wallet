import { fakeReader } from '../../test/fakes/reader';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import { listedTokensFor } from '../tokens/lists';
import { refreshBalances } from './refresh';

const account = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const sepolia = chainById(11155111);
const usdc = listedTokensFor(11155111).find((token) => token.symbol === 'USDC');
const stranger = '0x1111111111111111111111111111111111111111';

function accessOf(readers: readonly ChainReader[]): ChainAccess {
  return {
    signingPair: () => null,
    display: (_chain, count) => readers.slice(0, count),
    ensPair: () => null,
    allDown: () => readers.length === 0,
    setUserUrls: () => undefined,
    probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
  };
}

const head = { number: 100n, timestamp: 1n, baseFeePerGas: 1n };

function reader(url: string, balance: bigint, tokens: (bigint | null)[] = []) {
  return fakeReader(url, {
    head: () => Promise.resolve(head),
    balance: () => Promise.resolve(balance),
    tokenBalances: (_owner, addresses, block) => {
      expect(block).toBe(100n);
      return Promise.resolve(addresses.map((_address, at) => tokens[at] ?? 0n));
    },
  });
}

describe('refreshBalances', () => {
  it('reads native and listed token balances at the common block', async () => {
    const tokenBalances = [2_500_000n];
    const result = await refreshBalances({
      access: accessOf([reader('a', 5n, tokenBalances), reader('b', 5n, tokenBalances)]),
      chain: sepolia,
      account,
      discovered: [],
      nowMs: 1234,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot).toMatchObject({
      chainId: 11155111,
      native: 5n,
      nativeAgreement: 'agree',
      blockNumber: 100n,
      atMs: 1234,
    });
    expect(result.snapshot.tokens).toEqual([{ token: usdc?.address, balance: 2_500_000n }]);
  });

  it('marks a balance whose sources disagree and keeps the lower value', async () => {
    const result = await refreshBalances({
      access: accessOf([reader('a', 9n), reader('b', 4n)]),
      chain: sepolia,
      account,
      discovered: [],
      nowMs: 0,
    });
    expect(result.ok && result.snapshot).toMatchObject({ native: 4n, nativeAgreement: 'disagree' });
  });

  it('works from one source and says so', async () => {
    const result = await refreshBalances({
      access: accessOf([reader('a', 3n)]),
      chain: sepolia,
      account,
      discovered: [],
      nowMs: 0,
    });
    expect(result.ok && result.snapshot).toMatchObject({ native: 3n, nativeAgreement: 'single' });
  });

  it('reads tokens found in transfer logs as well as listed ones', async () => {
    const asked: string[] = [];
    const spy = fakeReader('a', {
      head: () => Promise.resolve(head),
      balance: () => Promise.resolve(0n),
      tokenBalances: (_owner, addresses) => {
        asked.push(...addresses);
        return Promise.resolve(addresses.map(() => 1n));
      },
    });
    await refreshBalances({
      access: accessOf([spy]),
      chain: sepolia,
      account,
      discovered: [{ chainId: 11155111, address: stranger, symbol: 'X', name: 'X', decimals: 18 }],
      nowMs: 0,
    });
    expect(asked).toContain(stranger);
  });

  it('drops tokens whose call failed or whose balance is zero', async () => {
    const result = await refreshBalances({
      access: accessOf([reader('a', 0n, [null])]),
      chain: sepolia,
      account,
      discovered: [],
      nowMs: 0,
    });
    expect(result.ok && result.snapshot.tokens).toEqual([]);
  });

  it('is unreachable when no endpoint answers', async () => {
    expect(
      await refreshBalances({
        access: accessOf([fakeReader('a')]),
        chain: sepolia,
        account,
        discovered: [],
        nowMs: 0,
      }),
    ).toEqual({ ok: false, reason: 'unreachable' });
    expect(
      await refreshBalances({
        access: accessOf([]),
        chain: sepolia,
        account,
        discovered: [],
        nowMs: 0,
      }),
    ).toEqual({ ok: false, reason: 'unreachable' });
  });
});
