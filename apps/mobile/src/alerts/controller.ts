import type { Address } from 'viem';

import type { FlagsResult } from '../api/flags';
import { approvalRecordsOf } from './records';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { maxPushHistory, type PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import type { VaultSlot } from '../vaults/padding';
import { hydrateInstallFlags, syncFlags, type InstallFlags, type InstallStorage } from './cache';
import { chainExposureDeps, readExposure, type ExposureDeps } from './exposure';
import { watcherLag, watcherStatus, type FeedHealth, type WatcherStatus } from './freshness';
import { matchPersona } from './persona';
import { rescanVaults } from './vaultRescan';
import {
  acknowledge as acknowledgeAlert,
  applyDrafts,
  closeStopped,
  markExpected as markAlertExpected,
  groupVaultChanges,
  openAlerts,
  resolveAlert,
  undoExpected as undoAlertExpected,
  vaultAlertKey,
  vaultsToSettle,
} from './state';
import type { Alert, AlertDraft, FlagMatcher, WatchedVault } from './types';

export type RefreshReason = 'start' | 'poll' | 'pull' | 'wake';

export interface AlertsState {
  /** One good fetch has happened, so "All clear" is allowed to be said. */
  loaded: boolean;
  checking: boolean;
  /** `cant-check` while the last fetch failed; `limited` once that has lasted over five minutes. */
  feed: 'ok' | 'cant-check' | 'limited';
  watcher: { status: WatcherStatus; lagMs: number | null };
  lastCheckedMs: number | null;
  /** Alerts from a stretch may be missing: the cursor expired or the cache moved on. */
  gap: boolean;
  openCount: number;
  redOpen: number;
}

export type AcknowledgeResult = 'acknowledged' | 'resolved' | 'still-active';

export interface AlertsControllerDeps {
  /** Pause between reads of a Delay the two nodes disagree on; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  persona: Store<PersonaData>;
  install: Store<InstallFlags>;
  storage: InstallStorage | null;
  /** Moves this persona's share of the union filter if its watched set changed. Never throws. */
  syncFilter: () => Promise<void>;
  health: FeedHealth;
  fetch: (since: string | undefined) => Promise<FlagsResult>;
  access: ChainAccess;
  chains: () => readonly SupportedChain[];
  /** The vaults this persona owns, from its own store. */
  vaults: () => readonly WatchedVault[];
  /** The slots a read cycle covers, from the book's plan. */
  slots: () => Promise<readonly VaultSlot[]>;
  /** Which flags concern this persona; the core in the app. */
  match: FlagMatcher;
  nowMs: () => number;
  /** Chain readers for an alert's account; replaceable so tests need no network. */
  exposure?: (chain: SupportedChain, account: Address) => ExposureDeps;
}

export interface AlertsController {
  state: Store<AlertsState>;
  /** Fetches the signed feed, then matches it. Callers that arrive together share one run. */
  refresh(reason: RefreshReason): Promise<void>;
  /** Reads the vaults' queues from the chain now, whatever the cache says. Part of the first-launch plan. */
  rescanNow(): Promise<void>;
  /** After this phone's own stop went through: reads the vault's counter and closes what it took out. */
  stoppedHere(chainId: number | bigint, address: string): Promise<void>;
  /** Matches the cache this install already holds against the open persona, without a request. */
  match(): void;
  /** Adds alerts the phone worked out itself, such as a new unlimited approval. True if any was new. */
  addDrafts(drafts: readonly AlertDraft[]): boolean;
  acknowledge(key: string, force: boolean): Promise<AcknowledgeResult>;
  markExpected(key: string): void;
  undoExpected(key: string): void;
  dismissGap(): void;
  /** Starts the foreground poll. `random` is injectable so the schedule is testable. */
  startPolling(random?: () => number): () => void;
}

const pollMs = 30_000;
const pollJitterMs = 5_000;

export function createAlertsController(deps: AlertsControllerDeps): AlertsController {
  const state = createStore<AlertsState>({
    loaded: deps.install.get().cursor !== null,
    checking: false,
    feed: 'ok',
    watcher: { status: 'unknown', lagMs: null },
    lastCheckedMs: deps.health.lastGoodAtMs(),
    gap: deps.persona.get().alerts.missed,
    openCount: 0,
    redOpen: 0,
  });
  let inflight: Promise<void> | null = null;
  // Set when the cache could not cover what this persona missed; cleared once the chain has.
  let rescanPending = false;
  // The cache gap a finished rescan already covered. The same gap stays true until a newer flag
  // arrives, and reading every vault's queue again for it on each poll would only repeat itself.
  let coveredThrough = 0n;
  // Vaults this phone stopped itself since launch. Kept in memory only, so it leaves no trace.
  const stoppedHere = new Set<string>();

  function counts(): Pick<AlertsState, 'openCount' | 'redOpen'> {
    // Counted as the list shows them, or Home would say 7 where Alerts lists one card.
    const open = groupVaultChanges(openAlerts(deps.persona.get().alerts));
    return {
      openCount: open.length,
      redOpen: open.filter((alert) => alert.level === 'red').length,
    };
  }

  function publish(change: Partial<AlertsState>): void {
    state.set((previous) => ({ ...previous, ...counts(), ...change }));
  }

  function runMatch(): { matched: boolean; ok: boolean } {
    const before = deps.persona.get();
    try {
      const result = matchPersona({
        cache: deps.install.get(),
        alerts: before.alerts,
        persona: before,
        vaults: deps.vaults(),
        match: deps.match,
        nowMs: deps.nowMs(),
      });
      deps.persona.set((data) => ({ ...data, alerts: result.data }));
      return { matched: result.notify.length > 0, ok: true };
    } catch {
      // The core could not answer, so nothing is decided: the watermark stays and the next
      // refresh matches the same flags again.
      return { matched: false, ok: false };
    }
  }

  /**
   * The cache keeps a bounded window, so a persona that was away, or a flood that overran it,
   * can leave queued withdrawals with no flag behind them. The vaults' own Delay queues are
   * read from the chain instead.
   */
  async function rescan(): Promise<boolean> {
    const gap = deps.install.get().droppedThrough;
    const found = await rescanVaults({
      slots: await deps.slots(),
      chains: deps.chains(),
      access: deps.access,
      ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
    });
    const now = deps.nowMs();
    const known = new Set(deps.persona.get().alerts.items.map((alert) => alert.key));
    const drafts = found.drafts.filter((draft) => !known.has(draft.key));
    const before = deps.persona.get().alerts;
    const after = found.counters.reduce(
      (alerts, counter) => closeStopped(alerts, counter, now, stoppedHere),
      drafts.length > 0 ? applyDrafts(before, drafts, now).data : before,
    );
    // Every persona write is seen by every screen, so an unchanged read writes nothing.
    if (after !== before) deps.persona.set((data) => ({ ...data, alerts: after }));
    if (found.complete) {
      rescanPending = false;
      coveredThrough = gap;
    }
    return drafts.length > 0;
  }

  async function readWatcher(): Promise<AlertsState['watcher']> {
    const chains = deps.chains();
    const chainHeads: Record<number, bigint | undefined> = {};
    await Promise.all(
      chains.map(async (chain) => {
        for (const reader of deps.access.display(chain, 2)) {
          try {
            chainHeads[chain.id] = (await reader.head()).number;
            return;
          } catch {
            // The next endpoint may answer.
          }
        }
      }),
    );
    const lagMs = watcherLag({
      heads: deps.install.get().watcherHead,
      chainHeads,
      chains: chains.map((chain) => ({ id: chain.id, blocksPerDay: chain.blocksPerDay })),
    });
    const before = state.get().watcher;
    // Not being able to read a head is no news about the watcher, so the last reading stands.
    if (lagMs === null) return before;
    return { status: watcherStatus(lagMs, before.status), lagMs };
  }

  function remember(matched: boolean): void {
    deps.persona.set((data) => ({
      ...data,
      pushHistory: [...data.pushHistory, { atMs: deps.nowMs(), matched }].slice(-maxPushHistory),
    }));
  }

  async function run(reason: RefreshReason): Promise<void> {
    publish({ checking: true });
    await hydrateInstallFlags(deps.install, deps.storage);
    await deps.syncFilter();
    const outcome = await syncFlags({
      fetch: deps.fetch,
      state: deps.install,
      storage: deps.storage,
    });
    const now = deps.nowMs();
    if (outcome.kind === 'failed') {
      deps.health.failed(now);
      publish({
        checking: false,
        feed: deps.health.status(now) === 'limited' ? 'limited' : 'cant-check',
      });
      if (reason === 'wake') remember(false);
      return;
    }
    deps.health.succeeded(now);
    const alerts = deps.persona.get().alerts;
    const dropped = deps.install.get().droppedThrough;
    if (alerts.watermark > 0n && alerts.watermark < dropped && dropped > coveredThrough) {
      rescanPending = true;
    }
    const result = runMatch();
    const { ok } = result;
    let { matched } = result;
    // A stop alert is a reason to read the queues, never a reason by itself to close anything.
    const settle = vaultsToSettle(deps.persona.get().alerts, stoppedHere).size > 0;
    if (ok && (rescanPending || settle) && (await rescan())) matched = true;
    if (reason === 'wake') remember(matched);
    if (!ok) {
      publish({ checking: false, feed: 'cant-check' });
      return;
    }
    const watcher = await readWatcher();
    publish({
      checking: false,
      loaded: true,
      feed: 'ok',
      watcher,
      lastCheckedMs: now,
      gap: outcome.restarted || deps.persona.get().alerts.missed || state.get().gap,
    });
    if (outcome.restarted) {
      deps.persona.set((data) => ({ ...data, alerts: { ...data.alerts, missed: true } }));
    }
  }

  function rowsFor(alert: Alert, account: Address) {
    return approvalRecordsOf(deps.persona.get(), alert, account);
  }

  function refresh(reason: RefreshReason): Promise<void> {
    inflight ??= run(reason).finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return {
    state,
    refresh,
    async rescanNow() {
      await rescan();
    },
    async stoppedHere(chainId, address) {
      stoppedHere.add(vaultAlertKey(chainId, address));
      await rescan();
      publish({});
    },
    addDrafts(drafts) {
      const known = new Set(deps.persona.get().alerts.items.map((alert) => alert.key));
      const fresh = drafts.filter((draft) => !known.has(draft.key));
      if (fresh.length === 0) return false;
      const now = deps.nowMs();
      deps.persona.set((data) => ({ ...data, alerts: applyDrafts(data.alerts, fresh, now).data }));
      publish({});
      return true;
    },
    match() {
      runMatch();
      publish({ gap: deps.persona.get().alerts.missed });
    },
    async acknowledge(key, force) {
      const alert = deps.persona.get().alerts.items.find((item) => item.key === key);
      if (alert === undefined) return 'acknowledged';
      const now = deps.nowMs();
      if (alert.level === 'red' && alert.role === 'spender') {
        const chain = deps.chains().find((item) => item.id === alert.chainId);
        const account = accountOf(deps.persona.get(), alert);
        if (chain !== undefined && account !== null) {
          const factory =
            deps.exposure ??
            ((c, a) => chainExposureDeps(deps.access, c, a, Math.floor(now / 1000)));
          const read = await readExposure(factory(chain, account), rowsFor(alert, account));
          if (read.items.length > 0 && !read.live && !read.unknown) {
            deps.persona.set((data) => ({ ...data, alerts: resolveAlert(data.alerts, key, now) }));
            publish({});
            return 'resolved';
          }
          if (read.live && !force) return 'still-active';
        }
      }
      deps.persona.set((data) => ({ ...data, alerts: acknowledgeAlert(data.alerts, key, now) }));
      publish({});
      return 'acknowledged';
    },
    markExpected(key) {
      deps.persona.set((data) => ({
        ...data,
        alerts: markAlertExpected(data.alerts, key, deps.nowMs()),
      }));
      publish({});
    },
    undoExpected(key) {
      deps.persona.set((data) => ({ ...data, alerts: undoAlertExpected(data.alerts, key) }));
      publish({});
    },
    dismissGap() {
      deps.persona.set((data) => ({ ...data, alerts: { ...data.alerts, missed: false } }));
      publish({ gap: false });
    },
    startPolling(random = Math.random) {
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const tick = () => {
        if (stopped) return;
        void refresh('poll').finally(() => {
          if (stopped) return;
          const jitter = Math.round((random() * 2 - 1) * pollJitterMs);
          timer = setTimeout(tick, pollMs + jitter);
        });
      };
      timer = setTimeout(tick, 0);
      return () => {
        stopped = true;
        if (timer !== null) clearTimeout(timer);
      };
    },
  };
}

/** The account of the wallet an alert is about, read from that wallet's own approvals; null when it is not known. */
function accountOf(persona: PersonaData, alert: Alert): Address | null {
  if (alert.walletId === undefined) return null;
  for (const snapshot of Object.values(persona.approvals)) {
    if (snapshot.chainId === alert.chainId && snapshot.walletId === alert.walletId) {
      return snapshot.account;
    }
  }
  return null;
}
