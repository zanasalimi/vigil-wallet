import type { QueueLoad } from '../vaults/queue';
import {
  adapterDeps,
  adapterReader,
  bookOf,
  delayA,
  guardianBook,
  ownerBook,
  ownerKey,
  pairingOf,
  safeA,
  vaultOf,
} from '../../test/fakes/adapter';
import { createSnapshotter } from './snapshot';

jest.mock('../vaults/queue', () => ({
  ...jest.requireActual<object>('../vaults/queue'),
  loadQueue: jest.fn(),
}));
import { loadQueue } from '../vaults/queue';

const loaded = jest.mocked(loadQueue);

const waitingItem = {
  nonce: 3n,
  fields: { to: '0x00000000000000000000000000000000000000f1', value: 5n, data: '0x', operation: 0 },
  txHash: '0x01',
  queuedAt: 10n,
  unlocksAt: 500n,
  expiresAt: null,
  status: 'cooling',
  executable: false,
  foreign: false,
} as const;

function queue(items: readonly (typeof waitingItem)[]): QueueLoad {
  return {
    kind: 'ok',
    state: { txNonce: 0n, queueNonce: 0n, cooldown: 0n, expiration: 0n, headTimestamp: 0n },
    items,
    source: 'chain',
    serverIgnored: false,
    truncated: false,
    closed: [],
    historyComplete: true,
  };
}

/** The signer's plan for one vault and no pads, so a test can count what one vault reads. */
const onlyOwnerVault = {
  bookSlotPlan: () =>
    Promise.resolve({
      status: 'ok' as const,
      reserves: [],
      slots: [
        {
          chainId: '84532',
          safe: safeA,
          delay: '0x00000000000000000000000000000000000000d1',
          real: true,
        },
      ],
    }),
};

beforeEach(() => {
  loaded.mockReset();
  loaded.mockResolvedValue(queue([]));
});

describe('snapshot', () => {
  it('lists an owned vault with its waiting withdrawal and balance', async () => {
    loaded.mockResolvedValue(queue([waitingItem]));
    const deps = adapterDeps({ book: ownerBook });
    const result = await createSnapshotter(deps).snapshot();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [vault] = result.value.owned;
    expect(vault?.name).toBe('Savings');
    expect(vault?.status).toBe('waiting');
    expect(vault?.queue).toEqual([
      { nonce: 3n, value: 5n, to: '0x00000000000000000000000000000000000000f1', readyAt: 500 },
    ]);
    expect(vault?.balance).toBe(10n ** 18n);
    expect(result.value.offline).toBe(false);
    expect(result.value.network.name).toBe('Base Sepolia');
    expect(result.value.limits).toEqual({ owned: 4, guarded: 8 });
  });

  it('reads the listed tokens the vault holds and leaves out empty ones', async () => {
    const reader = (url: string) =>
      adapterReader(url, {
        tokenBalances: (_owner, tokens) =>
          Promise.resolve(tokens.map((_, at) => (at === 0 ? 7_367_880_000n : 0n))),
      });
    const deps = adapterDeps({ book: ownerBook, readers: [reader('a'), reader('b')] });
    const result = await createSnapshotter(deps).snapshot();
    const [vault] = result.ok ? result.value.owned : [];
    expect(vault?.tokens).toEqual([
      expect.objectContaining({ symbol: 'USDC', decimals: 6, balance: 7_367_880_000n }),
    ]);
  });

  it('shows no tokens when the chain could not be asked', async () => {
    const result = await createSnapshotter(adapterDeps({ book: ownerBook })).snapshot();
    expect(result.ok && result.value.owned[0]?.tokens).toEqual([]);
  });

  it('lists a guarded vault under the guarded segment', async () => {
    const result = await createSnapshotter(adapterDeps({ book: guardianBook })).snapshot();
    expect(result.ok && result.value.guarded).toHaveLength(1);
    expect(result.ok && result.value.owned).toHaveLength(0);
  });

  it('reads every slot the signer plans and keeps only the real answers', async () => {
    const pad = '0x00000000000000000000000000000000000000f9';
    const deps = adapterDeps({
      book: ownerBook,
      vault: {
        bookSlotPlan: () =>
          Promise.resolve({
            status: 'ok',
            reserves: [],
            slots: [
              {
                chainId: '84532',
                safe: safeA,
                delay: '0x00000000000000000000000000000000000000d1',
                real: true,
              },
              { chainId: '84532', safe: pad, delay: pad, real: false },
              { chainId: '84532', safe: pad, delay: pad, real: false },
            ],
          }),
      },
    });
    const result = await createSnapshotter(deps).snapshot();
    expect(loaded).toHaveBeenCalledTimes(3);
    expect(result.ok && result.value.owned).toHaveLength(1);
  });

  it('reads the same number of payer balances when two vaults share one payer', async () => {
    const safeB = '0x00000000000000000000000000000000000000a2';
    const otherOwner = '0x00000000000000000000000000000000000000b2';
    const reserves = [1, 2, 3, 4, 5].map(
      (n) => `0x000000000000000000000000000000000000010${String(n)}`,
    );
    const slot = (safe: string, real: boolean) => ({
      chainId: '84532',
      safe,
      delay: delayA,
      real,
    });
    const plan = {
      bookSlotPlan: () =>
        Promise.resolve({
          status: 'ok' as const,
          reserves,
          slots: [slot(safeA, true), slot(safeB, true), slot(reserves[0] ?? '', false)],
        }),
    };
    const secondVault = (owner: string) =>
      vaultOf({ pairingId: 'bb'.repeat(32), vault: { ...vaultOf().vault, safe: safeB, owner } });
    async function payersAsked(owner: string): Promise<string[]> {
      const asked: string[] = [];
      const reader = adapterReader('a', {
        balance: (address) => {
          asked.push(address.toLowerCase());
          return Promise.resolve(10n ** 18n);
        },
      });
      const book = bookOf(
        [pairingOf(), pairingOf({ id: 'bb'.repeat(32) })],
        [vaultOf(), secondVault(owner)],
      );
      await createSnapshotter(
        adapterDeps({ book, vault: plan, readers: [reader, adapterReader('b')] }),
      ).snapshot();
      return asked;
    }
    const shared = await payersAsked(ownerKey);
    const distinct = await payersAsked(otherOwner);
    expect(shared).toHaveLength(distinct.length);
    expect(shared.filter((address) => address === ownerKey)).toHaveLength(1);
  });

  it('pins a provisional vault the chain shows as planned', async () => {
    const pinned: string[][] = [];
    const book = bookOf([pairingOf()], [vaultOf({ state: { kind: 'provisional' } })]);
    const deps = adapterDeps({
      book,
      vault: {
        pairVerified: (_chain, _safe, snapshot) => {
          pinned.push(snapshot);
          return Promise.resolve({ status: 'ok' });
        },
      },
    });
    await createSnapshotter(deps).snapshot();
    expect(pinned).toEqual([[]]);
  });

  it('marks a vault the chain does not show as planned', async () => {
    const book = bookOf([pairingOf()], [vaultOf({ state: { kind: 'provisional' } })]);
    const deps = adapterDeps({
      book,
      deps: {
        vaultCore: {
          ...adapterDeps().vaultCore,
          verify: () => ({ kind: 'mismatch', field: 'owners' }),
        },
      },
    });
    const result = await createSnapshotter(deps).snapshot();
    expect(result.ok && result.value.owned[0]?.status).toBe('mismatch');
  });

  it('shows the book as offline when no reader answers', async () => {
    const deps = adapterDeps({ book: ownerBook, readers: [] });
    const result = await createSnapshotter(deps).snapshot();
    expect(result.ok && result.value.offline).toBe(true);
    expect(result.ok && result.value.owned).toHaveLength(1);
  });

  it('keeps the last reading when a later read fails', async () => {
    let now = 1_800_000_000_000;
    loaded.mockResolvedValueOnce(queue([waitingItem]));
    const snapshotter = createSnapshotter({
      ...adapterDeps({ book: ownerBook, vault: onlyOwnerVault }),
      nowMs: () => now,
    });
    await snapshotter.snapshot();
    loaded.mockResolvedValue({ kind: 'unavailable' });

    // One missed read, as a public node turning a burst away causes, is not yet offline.
    now += 30_000;
    snapshotter.forget();
    const missed = await snapshotter.snapshot();
    expect(missed.ok && missed.value.owned[0]?.queue).toHaveLength(1);
    expect(missed.ok && missed.value.offline).toBe(false);

    now += 31_000;
    snapshotter.forget();
    const lasting = await snapshotter.snapshot();
    expect(lasting.ok && lasting.value.owned[0]?.queue).toHaveLength(1);
    expect(lasting.ok && lasting.value.offline).toBe(true);
  });

  it('fails when the signer cannot read the book at all', async () => {
    const deps = adapterDeps({
      vault: { pairings: () => Promise.resolve({ status: 'failed', reason: 'internal' }) },
    });
    expect(await createSnapshotter(deps).snapshot()).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('reads again once after a short wait when the first read fails', async () => {
    const pairings = jest
      .fn()
      .mockResolvedValueOnce({ status: 'failed', reason: 'internal' })
      .mockResolvedValue({ status: 'ok', book: ownerBook });
    const sleep = jest.fn<Promise<void>, [number]>().mockResolvedValue(undefined);
    const deps = adapterDeps({ vault: { pairings }, deps: { sleep } });
    const result = await createSnapshotter(deps).snapshot();
    expect(result.ok).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0]?.[0]).toBeGreaterThan(0);
  });

  it('gives up after one retry and says the vaults are unavailable', async () => {
    const pairings = jest.fn().mockResolvedValue({ status: 'failed', reason: 'internal' });
    const sleep = jest.fn().mockResolvedValue(undefined);
    const deps = adapterDeps({ vault: { pairings }, deps: { sleep } });
    expect(await createSnapshotter(deps).snapshot()).toEqual({ ok: false, reason: 'unavailable' });
    expect(pairings).toHaveBeenCalledTimes(2);
  });

  it('reports a book the signer could not convert', async () => {
    const deps = adapterDeps({
      book: ownerBook,
      vault: { bookHealth: () => Promise.resolve({ status: 'conversion_failed' }) },
    });
    const result = await createSnapshotter(deps).snapshot();
    expect(result.ok && result.value.health).toBe('conversion-failed');
  });

  it('shares one read between screens that ask together', async () => {
    const snapshotter = createSnapshotter(adapterDeps({ book: ownerBook, vault: onlyOwnerVault }));
    await Promise.all([snapshotter.snapshot(), snapshotter.snapshot()]);
    expect(loaded).toHaveBeenCalledTimes(1);
  });
});

describe('subscribe', () => {
  it('tells listeners when a periodic read finds a change and stops with the last one', async () => {
    let tick: () => void = () => undefined;
    let stopped = false;
    const deps = adapterDeps({
      book: ownerBook,
      deps: {
        every: (run) => {
          tick = run;
          return () => {
            stopped = true;
          };
        },
      },
    });
    const snapshotter = createSnapshotter(deps);
    const heard: string[] = [];
    const stop = snapshotter.subscribe(() => heard.push('changed'));
    await snapshotter.snapshot();
    loaded.mockResolvedValue(queue([waitingItem]));
    tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(heard).toEqual(['changed']);
    stop();
    expect(stopped).toBe(true);
  });
});
