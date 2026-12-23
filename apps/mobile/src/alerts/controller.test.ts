import { encodeAbiParameters, type Hex } from 'viem';

import type { Flag, FlagsResult } from '../api/flags';
import { createStore } from '../store/store';
import { emptyPersona, type PersonaData } from '../store/persona';
import { walletIdOf } from '../../test/fakes/wallets';
import { fakeMatcher } from '../../test/fakes/matcher';
import { answerBatches, fakeReader } from '../../test/fakes/reader';
import { accessWith } from '../../test/fakes/services';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import {
  emptyInstallFlags,
  encodeInstallFlags,
  mergeFlags,
  type InstallFlags,
  type InstallStorage,
} from './cache';
import { applyDrafts } from './state';
import { emptyAlerts, type AlertDraft } from './types';
import { createAlertsController, type AlertsControllerDeps } from './controller';
import { createFeedHealth } from './freshness';
import type { ExposureDeps } from './exposure';
import type { WatchedVault } from './types';
import { vaultChainId } from '../vaultbook/network';
import { vaultSlots } from '../vaults/padding';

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
      walletId: walletIdOf(1),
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
    complete: true,
    watcherHead: [{ chainId: 11155111, blockNumber: 100n }],
    simulation: [],
  };
}

function setup(
  options: {
    persona?: PersonaData;
    feed?: FlagsResult[];
    chainHead?: bigint | null;
    exposure?: ExposureDeps;
    storage?: InstallStorage;
    vaults?: WatchedVault[];
    install?: InstallFlags;
    access?: ChainAccess;
  } = {},
) {
  const clock = { now: 1_000_000 };
  const persona = createStore(options.persona ?? withApproval);
  const install = createStore<InstallFlags>(options.install ?? emptyInstallFlags);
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
    sleep: () => Promise.resolve(),
    persona,
    install,
    storage: options.storage ?? null,
    syncFilter,
    health: createFeedHealth(),
    fetch,
    access: options.access ?? accessWith([reader]),
    chains: () => [chainById(11155111)],
    vaults: () => options.vaults ?? [],
    slots: () => Promise.resolve(vaultSlots(options.vaults ?? [], vaultChainId)),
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

  it('reads the exposure of the wallet the alert belongs to, not of another one', async () => {
    const other = '0x00000000000000000000000000000000000000a2' as const;
    const first = withApproval.approvals['11155111:x'];
    if (first === undefined) throw new Error('fixture');
    const asked: string[] = [];
    const persona: PersonaData = {
      ...withApproval,
      approvals: {
        ...withApproval.approvals,
        '11155111:y': { ...first, account: other, walletId: walletIdOf(2) },
      },
    };
    const parts = setup({
      persona,
      feed: [ok([flag(1)], '1')],
    });
    parts.deps.exposure = (_chain, account) => {
      asked.push(account);
      return {
        confirm: () => Promise.resolve([{ kind: 'gone' }]),
        balanceOf: () => Promise.resolve(0n),
      };
    };
    const rebuilt = createAlertsController(parts.deps);
    await rebuilt.refresh('start');
    const second = parts.persona.get().alerts.items.find((item) => item.walletId === walletIdOf(2));
    expect(parts.persona.get().alerts.items).toHaveLength(2);
    await rebuilt.acknowledge(second?.key ?? '', false);
    expect(asked).toEqual([other]);
  });

  it('only acknowledges an alert that names no wallet, since there is nothing to read', async () => {
    const first = withApproval.approvals['11155111:x'];
    if (first === undefined) throw new Error('fixture');
    const legacy = {
      chainId: first.chainId,
      account: first.account,
      records: first.records,
      risk: first.risk,
      toBlock: first.toBlock,
      headBlock: first.headBlock,
      atMs: first.atMs,
    };
    const asked: string[] = [];
    const parts = setup({
      persona: { ...withApproval, approvals: { '11155111:x': legacy } },
      feed: [ok([flag(1)], '1')],
    });
    parts.deps.exposure = (_chain, account) => {
      asked.push(account);
      return { confirm: () => Promise.resolve([]), balanceOf: () => Promise.resolve(0n) };
    };
    const rebuilt = createAlertsController(parts.deps);
    await rebuilt.refresh('start');
    const key = parts.persona.get().alerts.items[0]?.key ?? '';
    expect(await rebuilt.acknowledge(key, false)).toBe('acknowledged');
    expect(asked).toEqual([]);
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

describe('a persona that is behind the cache', () => {
  const safe = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
  const delay = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
  const vault: WatchedVault = { chainId: 11155111, safe, delay };
  const uint = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

  // txNonce, queueNonce, cooldown and expiration in the order the Delay is asked.
  function chain(txNonce: bigint, queueNonce: bigint, agree = () => true): ChainAccess {
    const reader = (url: string, extra: () => bigint) =>
      fakeReader(url, {
        head: () => Promise.resolve({ number: 100n, timestamp: 1n, baseFeePerGas: 1n }),
        call: answerBatches(
          (_to, data) => {
            const answers: Record<string, bigint> = {
              '0xc66323e5': txNonce,
              '0xde8dd91d': queueNonce + extra(),
            };
            return Promise.resolve(uint(answers[data.slice(0, 10)] ?? 86_400n));
          },
          () => 1n,
        ),
      });
    return accessWith([reader('a', () => 0n), reader('b', () => (agree() ? 0n : 1n))]);
  }

  const stale: InstallFlags = { ...emptyInstallFlags, cursor: '100', droppedThrough: 100n };
  const behind: PersonaData = {
    ...emptyPersona,
    alerts: { ...emptyAlerts, watermark: 5n },
  };

  it('raises a Red alert for a withdrawal it finds waiting in the vault', async () => {
    const parts = setup({
      persona: behind,
      install: stale,
      vaults: [vault],
      access: chain(3n, 5n),
      feed: [ok([], '100')],
    });
    await parts.controller.refresh('start');
    const found = parts.persona
      .get()
      .alerts.items.filter((alert) => alert.kind === 'vault_withdrawal_queued');
    expect(found.map((alert) => [alert.level, alert.nonce])).toEqual([
      ['red', '4'],
      ['red', '3'],
    ]);
    expect(parts.controller.state.get().redOpen).toBe(2);
  });

  it('adds nothing when the queue is empty', async () => {
    const parts = setup({
      persona: behind,
      install: stale,
      vaults: [vault],
      access: chain(5n, 5n),
      feed: [ok([], '100')],
    });
    await parts.controller.refresh('start');
    expect(parts.persona.get().alerts.items).toEqual([]);
  });

  it('leaves an alert it already has untouched', async () => {
    const parts = setup({
      persona: behind,
      install: mergeFlags(
        stale,
        [
          flag(50, {
            address: safe,
            kind: 'vault_tx_queued',
            facts: { queue_nonce: '3' },
          }),
        ],
        '100',
      ),
      vaults: [vault],
      access: chain(3n, 4n),
      feed: [ok([], '100')],
    });
    await parts.controller.refresh('start');
    const items = parts.persona.get().alerts.items;
    expect(items).toHaveLength(1);
    expect(items[0]?.count).toBe(1);
  });

  describe('after a stop', () => {
    const base = { chainId: vault.chainId, address: safe, role: 'vault' as const, flagId: '1' };
    const queued: AlertDraft = {
      ...base,
      key: `vault_withdrawal_queued|${String(vault.chainId)}|${safe.toLowerCase()}|3`,
      kind: 'vault_withdrawal_queued',
      level: 'red',
      nonce: '3',
      blockNumber: 1n,
      facts: {},
      count: 1,
    };
    const stop: AlertDraft = {
      ...queued,
      key: `vault_config_changed|${String(vault.chainId)}|${safe.toLowerCase()}|delay_nonce_set:4`,
      kind: 'vault_config_changed',
      level: 'caution',
      nonce: 'delay_nonce_set:4',
    };
    const stopped: PersonaData = {
      ...emptyPersona,
      alerts: applyDrafts(emptyAlerts, [queued, stop], 1).data,
    };
    const queuedState = (parts: ReturnType<typeof setup>) =>
      parts.persona.get().alerts.items.find((alert) => alert.key === queued.key)?.state;

    it('closes the queued alert once the chain shows the stop took it out', async () => {
      const parts = setup({
        persona: stopped,
        vaults: [vault],
        access: chain(4n, 4n),
        feed: [ok([], '100')],
      });
      await parts.controller.refresh('start');
      expect(queuedState(parts)).toBe('resolved');
    });

    it('keeps it open while the chain still holds it, whatever the stop alert says', async () => {
      const parts = setup({
        persona: stopped,
        vaults: [vault],
        access: chain(3n, 4n),
        feed: [ok([], '100')],
      });
      await parts.controller.refresh('start');
      expect(queuedState(parts)).toBe('open');
    });

    const queuedOnly: PersonaData = {
      ...emptyPersona,
      alerts: applyDrafts(emptyAlerts, [queued], 1).data,
    };

    it("closes it after this phone's own stop, which brings no stop alert", async () => {
      const parts = setup({ persona: queuedOnly, vaults: [vault], access: chain(4n, 4n) });
      await parts.controller.stoppedHere(vault.chainId, safe);
      expect(queuedState(parts)).toBe('resolved');
    });

    it("keeps it open after this phone's own stop while the chain still holds it", async () => {
      const parts = setup({ persona: queuedOnly, vaults: [vault], access: chain(3n, 4n) });
      await parts.controller.stoppedHere(vault.chainId, safe);
      expect(queuedState(parts)).toBe('open');
    });

    it('closes nothing on a chain read without a stop from anywhere', async () => {
      const parts = setup({ persona: queuedOnly, vaults: [vault], access: chain(4n, 4n) });
      await parts.controller.rescanNow();
      expect(queuedState(parts)).toBe('open');
    });
  });

  describe('the reads a rescan makes', () => {
    // Every address the two sources were asked about, with the call that asked.
    function recordedReads(): { access: ChainAccess; calls: string[] } {
      const calls: string[] = [];
      const reader = (url: string) =>
        fakeReader(url, {
          head: () => {
            calls.push(`${url}:head`);
            return Promise.resolve({ number: 100n, timestamp: 1n, baseFeePerGas: 1n });
          },
          call: answerBatches(
            (_to, data) => {
              calls.push(`${url}:${data.slice(0, 10)}`);
              return Promise.resolve(uint(3n));
            },
            () => 1n,
          ),
        });
      return { access: accessWith([reader('a'), reader('b')]), calls };
    }

    it('reads the same things for a persona with no vault as for one with a vault', async () => {
      const real = recordedReads();
      await setup({
        persona: behind,
        install: stale,
        vaults: [vault],
        access: real.access,
        feed: [ok([], '100')],
      }).controller.refresh('start');
      const duress = recordedReads();
      await setup({
        persona: behind,
        install: stale,
        vaults: [],
        access: duress.access,
        feed: [ok([], '100')],
      }).controller.refresh('start');
      expect(duress.calls.length).toBeGreaterThan(0);
      expect([...duress.calls].sort()).toEqual([...real.calls].sort());
    });

    it('reads the same for a persona with none, one or several vaults', async () => {
      const logs: string[][] = [];
      for (const count of [0, 1, 3]) {
        const reads = recordedReads();
        const vaults = Array.from({ length: count }, () => vault);
        await setup({
          persona: behind,
          install: stale,
          vaults,
          access: reads.access,
          feed: [ok([], '100')],
        }).controller.refresh('start');
        logs.push([...reads.calls].sort());
      }
      expect(logs[0]?.length).toBeGreaterThan(0);
      expect(logs[1]).toEqual(logs[0]);
      expect(logs[2]).toEqual(logs[0]);
    });

    it('raises no alert from the reads made for a persona with no vault', async () => {
      const parts = setup({
        persona: behind,
        install: stale,
        vaults: [],
        access: chain(0n, 9n),
        feed: [ok([], '100')],
      });
      await parts.controller.refresh('start');
      expect(parts.persona.get().alerts.items).toEqual([]);
    });

    it('reads the vault queues once for a gap it has already covered, not on every poll', async () => {
      const reads = recordedReads();
      const parts = setup({
        persona: behind,
        install: stale,
        vaults: [vault],
        access: reads.access,
        feed: [ok([], '100'), ok([], '100'), ok([], '100')],
      });
      await parts.controller.refresh('start');
      const first = reads.calls.length;
      expect(first).toBeGreaterThan(0);
      await parts.controller.refresh('poll');
      await parts.controller.refresh('poll');
      const later = reads.calls.slice(first).filter((call) => !call.endsWith(':head'));
      expect(later).toEqual([]);
    });

    it('does not ask about a persona with no vault when it is up to date', async () => {
      const reads = recordedReads();
      await setup({
        persona: { ...emptyPersona, alerts: { ...emptyAlerts, watermark: 100n } },
        install: stale,
        vaults: [],
        access: reads.access,
        feed: [ok([], '100')],
      }).controller.refresh('start');
      expect(reads.calls.filter((call) => !call.endsWith(':head'))).toEqual([]);
    });
  });

  it('does not read the chain for a persona that is up to date', async () => {
    const head = jest.fn(() => Promise.reject(new Error('unexpected read')));
    const parts = setup({
      persona: { ...emptyPersona, alerts: { ...emptyAlerts, watermark: 100n } },
      install: stale,
      vaults: [vault],
      access: accessWith([fakeReader('a', { call: head }), fakeReader('b', { call: head })]),
      feed: [ok([], '100')],
    });
    await parts.controller.refresh('start');
    expect(head).not.toHaveBeenCalled();
  });

  it('finds nothing when the two sources disagree, and looks again on the next refresh', async () => {
    let agree = false;
    const parts = setup({
      persona: behind,
      install: stale,
      vaults: [vault],
      access: chain(3n, 5n, () => agree),
      feed: [ok([], '100'), ok([], '100')],
    });
    await parts.controller.refresh('start');
    expect(parts.persona.get().alerts.items).toEqual([]);
    expect(parts.persona.get().alerts.missed).toBe(true);
    agree = true;
    await parts.controller.refresh('poll');
    expect(parts.persona.get().alerts.items).toHaveLength(2);
  });
});

describe('addDrafts', () => {
  const unlimited = {
    key: `unlimited_approval|1|${spender.toLowerCase()}|${token.toLowerCase()}`,
    kind: 'unlimited_approval' as const,
    level: 'caution' as const,
    chainId: 1,
    address: spender,
    role: 'spender' as const,
    nonce: '',
    token,
    flagId: '',
    blockNumber: 21_000_000n,
    facts: {},
    count: 1,
  };

  it('puts a draft made on the phone into the list and counts it as needing attention', () => {
    const { controller, persona } = setup();
    expect(controller.addDrafts([unlimited])).toBe(true);
    expect(persona.get().alerts.items.map((item) => item.key)).toEqual([unlimited.key]);
    expect(persona.get().alerts.items[0]?.token).toBe(token);
    expect(controller.state.get().openCount).toBe(1);
  });

  it('counts the changes of one vault as the single card the Alerts screen shows', () => {
    const { controller } = setup();
    const change = (nonce: string) => ({
      ...unlimited,
      key: `vault_config_changed|1|0xv|${nonce}`,
      kind: 'vault_config_changed' as const,
      level: 'red' as const,
      role: 'vault' as const,
      nonce,
    });
    controller.addDrafts([change('1'), change('2'), change('3')]);
    expect(controller.state.get()).toMatchObject({ openCount: 1, redOpen: 1 });
  });

  it('does not bump the count of an alert it already holds, so a rescan stays quiet', () => {
    const { controller, persona } = setup();
    controller.addDrafts([unlimited]);
    expect(controller.addDrafts([unlimited])).toBe(false);
    expect(persona.get().alerts.items[0]?.count).toBe(1);
  });
});
