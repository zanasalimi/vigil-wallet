import { zeroAddress } from 'viem';
import { chainById } from '../chains/chains';
import { fakeReader } from '../../test/fakes/reader';
import { createChainAccess } from './access';

const sepolia = chainById(11155111);
const account = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

function setup() {
  const made: string[] = [];
  const access = createChainAccess({
    now: () => 0,
    makeReader: (_chain, url) => {
      made.push(url);
      return fakeReader(url, {
        head: () =>
          url.includes('ethpandaops')
            ? Promise.reject(new Error('down'))
            : Promise.resolve({ number: 1n, timestamp: 1n, baseFeePerGas: 1n }),
      });
    },
  });
  return { access, made };
}

describe('user endpoints', () => {
  const mine = 'https://mine.example.org';

  it("reads from the person's own endpoint first once it is set, and drops it when cleared", () => {
    const { access } = setup();
    access.setUserUrls({ 11155111: mine });
    expect(access.display(sepolia, 1).map((reader) => reader.url)).toEqual([mine]);
    access.setUserUrls({});
    expect(access.display(sepolia, 3).map((reader) => reader.url)).not.toContain(mine);
  });

  it('never lets the own endpoint stand in for the built-in side of a signing pair', () => {
    const { access } = setup();
    access.setUserUrls({ 11155111: mine });
    const urls = access.signingPair(sepolia)?.map((reader) => reader.url) ?? [];
    expect(urls.filter((url) => url === mine).length).toBeLessThanOrEqual(1);
    expect(urls.some((url) => url !== mine)).toBe(true);
  });

  it('asks an address which network it is, without keeping it', async () => {
    const access = createChainAccess({
      now: () => 0,
      makeReader: (_chain, url) =>
        fakeReader(url, {
          chainId: () => Promise.resolve(84532),
          head: () => Promise.resolve({ number: 7n, timestamp: 1n, baseFeePerGas: 1n }),
        }),
    });
    await expect(access.probeChainId(sepolia, mine)).resolves.toEqual({
      chainId: 84532,
      block: 7n,
    });
    expect(access.display(sepolia, 3).map((reader) => reader.url)).not.toContain(mine);
  });
});

describe('createChainAccess', () => {
  it('gives two built-in readers for reads that gate signing', () => {
    const { access } = setup();
    const pair = access.signingPair(sepolia);
    expect(pair?.map((reader) => reader.url).sort()).toEqual([
      'https://ethereum-sepolia-rpc.publicnode.com',
      'https://rpc.sepolia.ethpandaops.io',
    ]);
  });

  it('reads a chain only from the endpoints that replace its built-in ones', () => {
    const local = ['http://localhost:8545', 'http://localhost:18545'];
    const access = createChainAccess({
      now: () => 0,
      makeReader: (_chain, url) => fakeReader(url),
      builtInUrls: { 11155111: local },
    });
    expect(
      access
        .signingPair(sepolia)
        ?.map((reader) => reader.url)
        .sort(),
    ).toEqual([...local].sort());
    expect(
      access
        .display(sepolia, 5)
        .map((reader) => reader.url)
        .sort(),
    ).toEqual([...local].sort());
  });

  it('reuses a reader for the same endpoint', () => {
    const { access, made } = setup();
    access.signingPair(sepolia);
    access.signingPair(sepolia);
    expect(made).toHaveLength(2);
  });

  it('takes an endpoint out of display reads after three failed calls', async () => {
    const { access } = setup();
    const failing = access
      .signingPair(sepolia)
      ?.find((reader) => reader.url.includes('ethpandaops'));
    for (let i = 0; i < 3; i += 1) await failing?.head().catch(() => undefined);
    expect(access.display(sepolia, 2)).toHaveLength(1);
    expect(access.allDown(sepolia)).toBe(false);
  });

  it('still tries a rested endpoint for signing, so a recovered network is noticed at once', async () => {
    const { access } = setup();
    const failing = access
      .signingPair(sepolia)
      ?.find((reader) => reader.url.includes('ethpandaops'));
    for (let i = 0; i < 3; i += 1) await failing?.head().catch(() => undefined);
    expect(access.signingPair(sepolia)).toHaveLength(2);
  });

  it('does not rest an endpoint that only refuses a method it does not serve', async () => {
    const refusing = createChainAccess({
      now: () => 0,
      makeReader: (_chain, url) =>
        fakeReader(url, {
          transferLogs: () =>
            Promise.reject(new Error('Please specify an address in your request')),
        }),
    });
    const reader = refusing.display(sepolia, 1)[0];
    for (let i = 0; i < 5; i += 1)
      await reader?.transferLogs(account, 1n, 2n).catch(() => undefined);
    expect(refusing.signingPair(sepolia)).not.toBeNull();
  });

  it('still rests an endpoint whose log reads really fail', async () => {
    const broken = createChainAccess({
      now: () => 0,
      makeReader: (_chain, url) =>
        fakeReader(url, { transferLogs: () => Promise.reject(new Error('HTTP request failed')) }),
    });
    const reader = broken.display(sepolia, 1)[0];
    for (let i = 0; i < 3; i += 1)
      await reader?.transferLogs(account, 1n, 2n).catch(() => undefined);
    expect(broken.display(sepolia, 2)).toHaveLength(1);
  });

  it('asks again when a node turns a burst away, and stays healthy', async () => {
    let calls = 0;
    const access = createChainAccess({
      now: () => 0,
      sleep: () => Promise.resolve(),
      makeReader: (_chain, url) =>
        fakeReader(url, {
          head: () => {
            calls += 1;
            return calls % 2 === 1
              ? Promise.reject(Object.assign(new Error('rate limit exceeded'), { code: -32005 }))
              : Promise.resolve({ number: 1n, timestamp: 1n, baseFeePerGas: 1n });
          },
        }),
    });
    const [reader] = access.signingPair(sepolia) ?? [];
    for (let i = 0; i < 3; i += 1)
      await expect(reader?.head()).resolves.toMatchObject({ number: 1n });
    expect(access.display(sepolia, 2)).toHaveLength(2);
  });

  it('waits out a limit that lasts a few seconds before giving up', async () => {
    let calls = 0;
    const pauses: number[] = [];
    const access = createChainAccess({
      now: () => 0,
      sleep: (ms) => {
        pauses.push(ms);
        return Promise.resolve();
      },
      makeReader: (_chain, url) =>
        fakeReader(url, {
          head: () => {
            calls += 1;
            return calls <= 4
              ? Promise.reject(Object.assign(new Error('rate limit exceeded'), { code: -32005 }))
              : Promise.resolve({ number: 1n, timestamp: 1n, baseFeePerGas: 1n });
          },
        }),
    });
    const [reader] = access.signingPair(sepolia) ?? [];
    await expect(reader?.head()).resolves.toMatchObject({ number: 1n });
    expect(pauses.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(3_000);
  });

  it('asks a gas estimate again when the node only turned a burst away, but not a revert', async () => {
    let calls = 0;
    const access = createChainAccess({
      now: () => 0,
      sleep: () => Promise.resolve(),
      makeReader: (_chain, url) =>
        fakeReader(url, {
          estimateGas: () => {
            calls += 1;
            if (calls === 1) return Promise.reject(new Error('Request exceeds defined limit.'));
            if (calls === 2) return Promise.resolve(21_000n);
            return Promise.reject(new Error('execution reverted'));
          },
        }),
    });
    const [reader] = access.signingPair(sepolia) ?? [];
    const call = { from: zeroAddress, to: zeroAddress, data: '0x' as const, value: 0n };
    await expect(reader?.estimateGas(call)).resolves.toBe(21_000n);
    await expect(reader?.estimateGas(call)).rejects.toThrow('execution reverted');
    expect(calls).toBe(3);
  });

  it('keeps at most four requests in flight per endpoint, so a burst is not turned away', async () => {
    let inFlight = 0;
    let most = 0;
    const access = createChainAccess({
      now: () => 0,
      makeReader: (_chain, url) =>
        fakeReader(url, {
          head: async () => {
            inFlight += 1;
            most = Math.max(most, inFlight);
            await Promise.resolve();
            await Promise.resolve();
            inFlight -= 1;
            return { number: 1n, timestamp: 1n, baseFeePerGas: 1n };
          },
        }),
    });
    const reader = access.signingPair(sepolia)?.[0];
    if (reader === undefined) throw new Error('expected a reader');
    await Promise.all(Array.from({ length: 12 }, () => reader.head()));
    expect(most).toBe(4);
  });

  it('does not ask again after an ordinary failure', async () => {
    let calls = 0;
    const access = createChainAccess({
      now: () => 0,
      sleep: () => Promise.resolve(),
      makeReader: (_chain, url) =>
        fakeReader(url, {
          head: () => {
            calls += 1;
            return Promise.reject(new Error('fetch failed'));
          },
        }),
    });
    const [reader] = access.signingPair(sepolia) ?? [];
    await expect(reader?.head()).rejects.toThrow('fetch failed');
    expect(calls).toBe(1);
  });

  it('uses the registry chain of the mode for names', () => {
    const { access } = setup();
    expect(access.ensPair('testnet')?.every((reader) => reader.url.includes('sepolia'))).toBe(true);
  });

  describe('when the connection changes', () => {
    function withConnectivity() {
      let emit: (online: boolean) => void = () => undefined;
      const access = createChainAccess({
        now: () => 0,
        connectivity: {
          subscribe(listener) {
            emit = listener;
            return () => undefined;
          },
        },
        makeReader: (_chain, url) =>
          fakeReader(url, { head: () => Promise.reject(new Error('HTTP request failed')) }),
      });
      const failAll = async () => {
        for (let i = 0; i < 3; i += 1) {
          for (const reader of access.signingPair(sepolia) ?? [])
            await reader.head().catch(() => undefined);
        }
      };
      return {
        access,
        emit: (online: boolean) => {
          emit(online);
        },
        failAll,
      };
    }

    it('retries at once when the device goes from offline to online', async () => {
      const { access, emit, failAll } = withConnectivity();
      await failAll();
      expect(access.allDown(sepolia)).toBe(true);
      emit(false);
      emit(true);
      expect(access.allDown(sepolia)).toBe(false);
      expect(access.signingPair(sepolia)).not.toBeNull();
    });

    it('leaves the rest alone while the device stays online', async () => {
      const { access, emit, failAll } = withConnectivity();
      await failAll();
      emit(true);
      emit(true);
      expect(access.allDown(sepolia)).toBe(true);
    });

    it('leaves the rest alone when the device goes offline', async () => {
      const { access, emit, failAll } = withConnectivity();
      await failAll();
      emit(false);
      expect(access.allDown(sepolia)).toBe(true);
    });

    it('still rests an endpoint that fails while online', async () => {
      const { access, emit, failAll } = withConnectivity();
      emit(false);
      emit(true);
      await failAll();
      expect(access.allDown(sepolia)).toBe(true);
      expect(access.display(sepolia, 2)).toHaveLength(1);
    });
  });
});
