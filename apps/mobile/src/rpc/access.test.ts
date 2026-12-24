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

  describe('a node still limited after every retry', () => {
    const base = chainById(84532);
    const nodes = ['https://a.example', 'https://b.example', 'https://c.example'];
    const limit = () =>
      Promise.reject(Object.assign(new Error('rate limit exceeded'), { code: -32005 }));
    const block = { number: 1n, timestamp: 1n, baseFeePerGas: 1n };

    function limitedAccess(
      head: (url: string) => ReturnType<typeof limit> | Promise<typeof block>,
    ) {
      return createChainAccess({
        now: () => 0,
        sleep: () => Promise.resolve(),
        builtInUrls: { 84532: nodes },
        makeReader: (_chain, url) => fakeReader(url, { head: () => head(url) }),
      });
    }

    const picks = (access: ReturnType<typeof createChainAccess>): string[] =>
      [1, 2, 3].flatMap(() => (access.signingPair(base) ?? []).map((reader) => reader.url));

    it('is rested at once, and signing still gets two sources', async () => {
      const access = limitedAccess((url) => (url === nodes[0] ? limit() : Promise.resolve(block)));
      const reader = access.signingPair(base)?.find((item) => item.url === nodes[0]);
      await expect(reader?.head()).rejects.toThrow('rate limit');
      expect(picks(access)).not.toContain(nodes[0]);
      expect(access.signingPair(base)).toHaveLength(2);
    });

    it('stays rested when a call sent before the rest answers after it', async () => {
      const late = Promise.withResolvers<typeof block>();
      let calls = 0;
      const access = limitedAccess((url) => {
        if (url !== nodes[0]) return Promise.resolve(block);
        calls += 1;
        return calls === 1 ? late.promise : limit();
      });
      const reader = access.signingPair(base)?.find((item) => item.url === nodes[0]);
      const slow = reader?.head();
      await expect(reader?.head()).rejects.toThrow('rate limit');
      late.resolve(block);
      await slow;
      expect(picks(access)).not.toContain(nodes[0]);
    });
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

describe('reads that wait behind each other', () => {
  const latencyMs = 600;
  const storm = 168;

  const answerLater = () =>
    new Promise<'0x'>((resolve) => {
      setTimeout(() => {
        resolve('0x');
      }, latencyMs);
    });

  function slowAccess() {
    return createChainAccess({
      now: () => 0,
      makeReader: (_chain, url) =>
        fakeReader(url, {
          code: () => answerLater(),
          codeAt: () => answerLater(),
        }),
    });
  }

  async function checkDuration(
    start: (access: ReturnType<typeof slowAccess>) => void,
  ): Promise<number> {
    jest.useFakeTimers();
    try {
      const access = slowAccess();
      start(access);
      const pair = access.signingPair(sepolia);
      if (pair === null) throw new Error('no pair');
      const finished: { at: number | null } = { at: null };
      void Promise.all(pair.map((reader) => reader.code(account))).then(() => {
        finished.at = Date.now();
      });
      const began = Date.now();
      await jest.advanceTimersByTimeAsync(120_000);
      if (finished.at === null) throw new Error('the check never finished');
      return finished.at - began;
    } finally {
      jest.useRealTimers();
    }
  }

  function sweep(access: ReturnType<typeof slowAccess>, lane: 'foreground' | 'background') {
    access.signingPair(sepolia, lane)?.forEach((reader) => {
      for (let at = 0; at < storm; at += 1) void reader.codeAt(account, BigInt(at));
    });
  }

  it('starves a recipient check when the sweep shares its lane', async () => {
    const elapsed = await checkDuration((access) => {
      sweep(access, 'foreground');
    });
    expect(elapsed).toBeGreaterThan(20_000);
  });

  it('answers a recipient check within two round trips while a background sweep runs', async () => {
    const elapsed = await checkDuration((access) => {
      sweep(access, 'background');
    });
    // The calls already on the wire finish first, then the check goes ahead of the rest of the sweep.
    expect(elapsed).toBe(2 * latencyMs);
  });

  it('still finishes the whole sweep, within the same four slots of each node', async () => {
    jest.useFakeTimers();
    try {
      let open = 0;
      let peak = 0;
      const access = createChainAccess({
        now: () => 0,
        makeReader: (_chain, url) =>
          fakeReader(url, {
            codeAt: () => {
              open += 1;
              peak = Math.max(peak, open);
              return new Promise((resolve) =>
                setTimeout(() => {
                  open -= 1;
                  resolve('0x');
                }, latencyMs),
              );
            },
          }),
      });
      const pair = access.signingPair(sepolia, 'background');
      if (pair === null) throw new Error('no pair');
      const reader = pair[0];
      const all = Promise.all(
        Array.from({ length: 30 }, (_, at) => reader.codeAt(account, BigInt(at))),
      );
      await jest.advanceTimersByTimeAsync(60_000);
      await expect(all).resolves.toHaveLength(30);
      expect(peak).toBe(4);
    } finally {
      jest.useRealTimers();
    }
  });
});
