import type { Flag, FlagsResult } from '../api/flags';
import { createStore } from '../store/store';
import { emptyPersona, type PersonaData } from '../store/persona';
import { fakeMatcher } from '../../test/fakes/matcher';
import { fakeReader } from '../../test/fakes/reader';
import { accessWith } from '../../test/fakes/services';
import { chainById } from '../chains/chains';
import {
  emptyInstallFlags,
  encodeInstallFlags,
  mergeFlags,
  type InstallFlags,
  type InstallStorage,
} from './cache';
import { createAlertsController, type AlertsControllerDeps } from './controller';
import { createFeedHealth } from './freshness';
import type { ExposureDeps } from './exposure';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const token = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
const me = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' as const;

function flag(id: number, overrides: Partial<Flag> = {}): Flag {
  return {
    id: String(id),
    chainId: 11155111,
    address: spender,
    kind: 'hacked_list',
    severity: 'red',
    blockNumber: 1n,
    publishedAtMs: id,
    facts: {},
    ...overrides,
  };
}

const withApproval: PersonaData = {
  ...emptyPersona,
  approvals: {
    '11155111:x': {
      chainId: 11155111,
      account: me,
      records: [
        {
          token,
          spender,
          standard: 'erc20',
          amount: null,
          tokenId: null,
          blockNumber: 1n,
          approvedAtMs: null,
        },
      ],
      risk: [],
      toBlock: 1n,
      headBlock: 1n,
      atMs: 1,
    },
  },
};

function ok(flags: Flag[], next: string, restarted = false): FlagsResult {
  return {
    ok: true,
    flags,
    pages: [],
    next,
    restarted,
    watcherHead: [{ chainId: 11155111, blockNumber: 100n }],
  };
}

function setup(
  options: {
    persona?: PersonaData;
    feed?: FlagsResult[];
    chainHead?: bigint | null;
    exposure?: ExposureDeps;
    storage?: InstallStorage;
  } = {},
) {
  const clock = { now: 1_000_000 };
  const persona = createStore(options.persona ?? withApproval);
  const install = createStore<InstallFlags>(emptyInstallFlags);
  const queue = [...(options.feed ?? [])];
  const syncFilter = jest.fn(() => Promise.resolve());
  const down: FlagsResult = { ok: false, reason: 'unavailable' };
  const fetch = jest.fn(() => Promise.resolve(queue.shift() ?? down));
  const head = options.chainHead === undefined ? 100n : options.chainHead;
  const reader = fakeReader('a', {
    head: () =>
      head === null
        ? Promise.reject(new Error('down'))
        : Promise.resolve({ number: head, timestamp: 1n, baseFeePerGas: 1n }),
  });
  const deps: AlertsControllerDeps = {
    persona,
    install,
    storage: options.storage ?? null,
    syncFilter,
    health: createFeedHealth(),
    fetch,
    access: accessWith([reader]),
    chains: () => [chainById(11155111)],
    vaults: () => [],
    match: fakeMatcher,
    nowMs: () => clock.now,
    exposure: () =>
      options.exposure ?? {
        confirm: () => Promise.resolve([]),
        balanceOf: () => Promise.resolve(null),
      },
  };
  return {
    controller: createAlertsController(deps),
    deps,
    persona,
    install,
    fetch,
    clock,
    syncFilter,
  };
}

describe('refresh', () => {
  it('continues from the cache the install saved, as a background wake would have left it', async () => {
    const saved = mergeFlags(emptyInstallFlags, [flag(1), flag(2, { address: me })], '2');
    const storage: InstallStorage = {
      load: () => Promise.resolve(encodeInstallFlags(saved)),
      save: () => Promise.resolve(),
    };
    const parts = setup({ feed: [ok([], '2')], storage });
    await parts.controller.refresh('start');
    expect(parts.fetch).toHaveBeenCalledWith('2');
    expect(parts.persona.get().alerts.items.map((alert) => alert.flagId)).toEqual(['1']);
  });

  it('moves the filter share on every refresh, also when the feed cannot be read', async () => {
    const parts = setup({ feed: [{ ok: false, reason: 'offline' }] });
    await parts.controller.refresh('start');
    expect(parts.syncFilter).toHaveBeenCalledTimes(1);
  });

  it('fetches, matches this persona and counts what needs attention', async () => {
    const parts = setup({ feed: [ok([flag(1), flag(2, { address: me })], '2')] });
    await parts.controller.refresh('start');
    const alerts = parts.persona.get().alerts;
    expect(alerts.items.map((alert) => alert.flagId)).toEqual(['1']);
    expect(alerts.watermark).toBe(2n);
    expect(parts.controller.state.get()).toMatchObject({
      loaded: true,
      checking: false,
      feed: 'ok',
      openCount: 1,
      redOpen: 1,
    });
  });

  it('is a cache hit for a second persona: it matches without asking the server again', async () => {
    const parts = setup({ feed: [ok([flag(1)], '1')] });
    await parts.controller.refresh('start');
    const other = createStore(emptyPersona);
    const second = createAlertsController({ ...parts.deps, persona: other });
    second.match();
    expect(parts.fetch).toHaveBeenCalledTimes(1);
    expect(other.get().alerts.items).toEqual([]);
    expect(other.get().alerts.watermark).toBe(1n);
  });

  it('decides nothing when the core cannot answer: no watermark move, no all clear, a retry next time', async () => {
    const parts = setup({ feed: [ok([flag(1)], '1'), ok([], '1')] });
    let failing = true;
    const control = createAlertsController({
      ...parts.deps,
      match: (flags, view, cancels) => {
        if (failing) throw new Error('core unavailable');
        return fakeMatcher(flags, view, cancels);
      },
    });
    await control.refresh('start');
    expect(parts.persona.get().alerts.watermark).toBe(0n);
    expect(control.state.get()).toMatchObject({ feed: 'cant-check' });
    failing = false;
    await control.refresh('poll');
    expect(parts.persona.get().alerts.items.map((alert) => alert.flagId)).toEqual(['1']);
    expect(control.state.get()).toMatchObject({ feed: 'ok', loaded: true });
  });

  it('says it cannot check when the feed fails, never all clear', async () => {
    const parts = setup({ feed: [{ ok: false, reason: 'unverified' }] });
    await parts.controller.refresh('start');
    expect(parts.controller.state.get()).toMatchObject({ loaded: false, feed: 'cant-check' });
  });

  it('keeps cached alerts and clears the failure on the next good fetch', async () => {
    const parts = setup({
      feed: [ok([flag(1)], '1'), { ok: false, reason: 'unavailable' }, ok([], '1')],
    });
    await parts.controller.refresh('start');
    await parts.controller.refresh('poll');
    expect(parts.controller.state.get().feed).toBe('cant-check');
    expect(parts.persona.get().alerts.items).toHaveLength(1);
    await parts.controller.refresh('poll');
    expect(parts.controller.state.get().feed).toBe('ok');
  });

  it('turns to limited protection after five minutes of failures', async () => {
    const parts = setup({ feed: [] });
    await parts.controller.refresh('start');
    parts.clock.now += 5 * 60_000 + 1;
    await parts.controller.refresh('poll');
    expect(parts.controller.state.get().feed).toBe('limited');
  });

  it('reports a late watcher from the heads and the chain', async () => {
    const parts = setup({ feed: [ok([], '0')], chainHead: 130n });
    await parts.controller.refresh('start');
    // 30 blocks of 12 s is 6 minutes behind.
    expect(parts.controller.state.get().watcher).toEqual({ status: 'late', lagMs: 360_000 });
  });

  it('leaves the watcher unknown when no chain answers', async () => {
    const parts = setup({ feed: [ok([], '0')], chainHead: null });
    await parts.controller.refresh('start');
    expect(parts.controller.state.get().watcher.status).toBe('unknown');
  });

  it('tells the user alerts may have been missed after the feed started over', async () => {
    const parts = setup({ feed: [ok([flag(1)], '1'), ok([flag(90)], '90', true)] });
    await parts.controller.refresh('start');
    await parts.controller.refresh('poll');
    expect(parts.controller.state.get().gap).toBe(true);
    parts.controller.dismissGap();
    expect(parts.controller.state.get().gap).toBe(false);
    expect(parts.persona.get().alerts.missed).toBe(false);
  });

  it('records the wake in this persona push history, matched or not', async () => {
    const parts = setup({ feed: [ok([flag(1)], '1'), ok([], '1')] });
    await parts.controller.refresh('wake');
    await parts.controller.refresh('wake');
    expect(parts.persona.get().pushHistory.map((event) => event.matched)).toEqual([true, false]);
  });

  it('shares a refresh that is already running', async () => {
    const parts = setup({ feed: [ok([], '0')] });
    await Promise.all([parts.controller.refresh('poll'), parts.controller.refresh('poll')]);
    expect(parts.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('handling alerts', () => {
  async function withAlert(exposure?: ExposureDeps, kind: Flag['kind'] = 'hacked_list') {
    const parts = setup({
      feed: [ok([flag(1, { kind, severity: kind === 'proxy_upgrade' ? 'caution' : 'red' })], '1')],
      ...(exposure === undefined ? {} : { exposure }),
    });
    await parts.controller.refresh('start');
    const key = parts.persona.get().alerts.items[0]?.key ?? '';
    return { ...parts, key };
  }

  it('acknowledges when the exposure reads zero and resolves the alert', async () => {
    const { controller, persona, key } = await withAlert({
      confirm: () => Promise.resolve([{ kind: 'gone' }]),
      balanceOf: () => Promise.resolve(0n),
    });
    expect(await controller.acknowledge(key, false)).toBe('resolved');
    expect(persona.get().alerts.items[0]?.state).toBe('resolved');
  });

  it('asks first when a red alert still has a live exposure', async () => {
    const { controller, persona, key } = await withAlert({
      confirm: () => Promise.resolve([{ kind: 'active', amount: 5n }]),
      balanceOf: () => Promise.resolve(9n),
    });
    expect(await controller.acknowledge(key, false)).toBe('still-active');
    expect(persona.get().alerts.items[0]?.state).toBe('open');
    expect(await controller.acknowledge(key, true)).toBe('acknowledged');
    expect(persona.get().alerts.items[0]?.state).toBe('acknowledged');
  });

  it('acknowledges when the chain could not be read, since revoking still works', async () => {
    const { controller, key } = await withAlert({
      confirm: () => Promise.resolve([{ kind: 'unconfirmed' }]),
      balanceOf: () => Promise.resolve(null),
    });
    expect(await controller.acknowledge(key, false)).toBe('acknowledged');
  });

  it('marks a caution expected and undoes it, and refuses a red one', async () => {
    const red = await withAlert();
    red.controller.markExpected(red.key);
    expect(red.persona.get().alerts.items[0]?.state).toBe('open');

    const caution = await withAlert(undefined, 'proxy_upgrade');
    caution.controller.markExpected(caution.key);
    expect(caution.persona.get().alerts.items[0]?.state).toBe('expected');
    expect(caution.controller.state.get().openCount).toBe(0);
    caution.controller.undoExpected(caution.key);
    expect(caution.persona.get().alerts.items[0]?.state).toBe('open');
  });
});

describe('polling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('checks on start and then every 30 seconds give or take 5', async () => {
    const parts = setup({ feed: [] });
    const stop = parts.controller.startPolling(() => 0.5);
    await jest.advanceTimersByTimeAsync(0);
    expect(parts.fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(24_999);
    expect(parts.fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(35_001);
    expect(parts.fetch.mock.calls.length).toBeGreaterThanOrEqual(2);
    stop();
    const calls = parts.fetch.mock.calls.length;
    await jest.advanceTimersByTimeAsync(120_000);
    expect(parts.fetch).toHaveBeenCalledTimes(calls);
  });
});
