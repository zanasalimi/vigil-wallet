import type { Address } from 'viem';

import type { ScannedAllowance } from '../alerts/coreMatch';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import type { WalletId } from '../signing/signer';
import { balanceKey, type PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import { findListedToken } from '../tokens/lists';
import { confirmApprovals, type Confirmation } from './confirm';
import type { ApprovalsQuery, ApprovalsResult } from './request';
import { gateFor } from './gate';
import { executeLimit, type LimitBuilder } from './limit';
import { executeRevoke, type RevokeDeps } from './revoke';
import { riskOf, rowFromRecord, type ApprovalRow } from './rows';
import {
  maxStoredRecords,
  recordKey,
  type ApprovalRecord,
  type ApprovalsSnapshot,
  type SpenderRisk,
} from './types';

export type ChainStatus =
  /** First scan, nothing cached yet. */
  | 'loading'
  /** The server has more history to report; the rows shown are what was found so far. */
  | 'backfilling'
  | 'ready'
  | 'offline'
  /** The backend did not answer or its reply did not verify. Revoking still works. */
  | 'unavailable';

export interface ChainView {
  chainId: number;
  name: string;
  status: ChainStatus;
  rows: ApprovalRow[];
  /** False when the server could not check every spender of the rows shown. */
  riskComplete: boolean;
  /** The rows come from a stored scan, not from this session. */
  cached: boolean;
  /** When the backend last answered, or null if it never has. */
  updatedAtMs: number | null;
}

export type Notice =
  | {
      kind: 'revoked';
      spender: Address;
      symbol: string;
      /** Which token it was, so the toast can show its logo. */
      chainId?: number;
      token?: Address;
      permits?: 'cancelled' | 'not-cancelled';
    }
  | {
      kind: 'limited';
      spender: Address;
      symbol: string;
      amount: bigint;
      decimals: number | null;
      chainId: number;
      token: Address;
    }
  | { kind: 'limit-failed' }
  | { kind: 'revoke-failed' }
  | { kind: 'not-revocable' }
  | { kind: 'short-of-fee'; chainId: number; shortfall: bigint }
  | { kind: 'revoke-offline' }
  | { kind: 'sources-disagree' };

export interface ApprovalsState {
  chains: ChainView[];
  /** Keys of rows whose revoke is on its way to confirmation. */
  revoking: ReadonlySet<string>;
  notice: Notice | null;
}

export interface ApprovalsController {
  state: Store<ApprovalsState>;
  /** Scans every enabled network, two at a time. Safe to call again: a scan in flight is shared. */
  load(): Promise<void>;
  retry(chainId: number): Promise<void>;
  revoke(row: ApprovalRow): Promise<void>;
  /** Cuts an unlimited approval to `amount` base units through the same signer sheet as a revoke. */
  limit(row: ApprovalRow, amount: bigint): Promise<void>;
  dismissNotice(): void;
}

/** A running deadline: `expired` resolves when it passes, and `cancel` frees the timer once the scan is over. */
export interface ScanTimer {
  expired: Promise<void>;
  cancel(): void;
}

export interface ApprovalsControllerDeps {
  account: Address;
  walletId: WalletId;
  /**
   * False for a wallet the user only watches and for a padding position: its scan is shown but never stored, so a
   * flag cannot be matched to an approval of a wallet that cannot revoke it. Defaults to true.
   */
  store?: boolean;
  chains: () => readonly SupportedChain[];
  access: ChainAccess;
  fetchPage: (query: ApprovalsQuery) => Promise<ApprovalsResult>;
  persona: Store<PersonaData>;
  nowMs: () => number;
  sleep: (ms: number) => Promise<void>;
  /**
   * Resolves after `ms`. A network whose scan has not finished by then is shown as not checked, so a hung endpoint
   * or a long queue behind other scans cannot leave the screen loading for ever. Absent means no deadline.
   */
  scanTimeout?: (ms: number) => ScanTimer;
  revoke: Pick<RevokeDeps, 'builder' | 'signer' | 'verdict' | 'risk' | 'riskSubjects'>;
  /** Builds approve(spender, amount) in the core. Absent until the core offers it: Limit then says it cannot. */
  limit?: LimitBuilder;
  /**
   * Called when a chain's scan has finished with the ERC-20 allowances it held before and after.
   * `previous` is null on a wallet's first scan, so what was already open is never announced.
   */
  onScanned?: (
    chainId: number,
    previous: readonly ScannedAllowance[] | null,
    current: readonly ScannedAllowance[],
  ) => void;
}

interface ChainData {
  records: ApprovalRecord[];
  confirmations: Map<string, Confirmation>;
  risk: SpenderRisk[];
  toBlock: bigint | null;
  headBlock: bigint;
  atMs: number | null;
  sweptAtMs: number | null;
  settledThrough: bigint | null;
  /** The allowances the last completed scan reported, which the next one is compared with for alerts. */
  baseline: ScannedAllowance[] | null;
  riskComplete: boolean;
  status: ChainStatus;
  cached: boolean;
}

interface TokenInfo {
  symbol: string;
  decimals: number | null;
}

const maxConcurrentChains = 2;
// Two refusals with no answer in between say the backend itself is down, not one network.
const backendDownAfter = 2;
const maxPages = 200;
export const scanDeadlineMs = 30_000;
const sweepEveryMs = 7 * 86_400_000;

/** One scan of one network: whether it may still write, how many pages it stored, and how to stop its timer. */
interface ScanRun {
  alive: boolean;
  pages: number;
  cancel: () => void;
}

// A call rather than a field read, so the check after each wait is not narrowed away by the one before it.
const dropped = (run: ScanRun): boolean => !run.alive;
// A rate-limited page is asked for again after 2, 4, 8 and 16 seconds before the chain is given up on.
const retryBaseMs = 2000;
const retryCapMs = 16_000;
const pageTries = 5;
const receiptPollMs = 4000;
const receiptPolls = 60;
const nftSymbol = 'NFT';
const unknownSymbol = 'Unknown token';

export function createApprovalsController(deps: ApprovalsControllerDeps): ApprovalsController {
  const data = new Map<number, ChainData>();
  const inflight = new Map<number, Promise<void>>();
  const infos = new Map<string, TokenInfo>();
  // What the backend has done since the last full load, so one dead server is learned once.
  const backend = { answered: 0, failed: 0 };
  const state = createStore<ApprovalsState>({ chains: [], revoking: new Set(), notice: null });

  const chainOf = (chainId: number): SupportedChain | undefined =>
    deps.chains().find((chain) => chain.id === chainId);
  const snapshotKey = (chainId: number) => balanceKey(chainId, deps.account);

  function dataFor(chainId: number): ChainData {
    const existing = data.get(chainId);
    if (existing !== undefined) return existing;
    const stored = deps.persona.get().approvals[snapshotKey(chainId)];
    const settledThrough = stored?.settledThrough ?? stored?.toBlock ?? null;
    const created: ChainData = {
      records: stored?.records ?? [],
      confirmations: new Map(),
      risk: stored?.risk ?? [],
      toBlock: stored?.toBlock ?? null,
      headBlock: stored?.headBlock ?? 0n,
      atMs: stored?.atMs ?? null,
      sweptAtMs: stored?.sweptAtMs ?? null,
      settledThrough,
      // Rows a scan stored without finishing were never compared, so they are not part of it. Older
      // snapshots did not keep the baseline, so it is rebuilt from the rows up to the settled block.
      baseline:
        stored?.baseline ??
        (settledThrough === null
          ? null
          : allowancesOf(
              chainId,
              (stored?.records ?? []).filter((record) => record.blockNumber <= settledThrough),
            )),
      riskComplete: true,
      status: 'loading',
      cached: stored !== undefined,
    };
    data.set(chainId, created);
    return created;
  }

  function infoOf(chainId: number, record: ApprovalRecord): TokenInfo {
    const listed = findListedToken(chainId, record.token);
    if (listed !== undefined) return { symbol: listed.symbol, decimals: listed.decimals };
    return (
      infos.get(`${String(chainId)}:${record.token.toLowerCase()}`) ?? {
        symbol:
          record.standard === 'erc20' || record.standard === 'permit2' ? unknownSymbol : nftSymbol,
        decimals: null,
      }
    );
  }

  function rowsOf(chainId: number): ApprovalRow[] {
    const entry = dataFor(chainId);
    const now = deps.nowMs();
    const age = entry.atMs === null ? Number.POSITIVE_INFINITY : now - entry.atMs;
    return entry.records.flatMap((record) => {
      const key = `${String(chainId)}|${recordKey(record)}`;
      const confirmation = entry.confirmations.get(key);
      if (confirmation?.kind === 'gone') return [];
      const info = infoOf(chainId, record);
      const risk = entry.risk.find((item) => item.spender === record.spender);
      return [
        rowFromRecord({
          record,
          chainId,
          key,
          amount: confirmation?.kind === 'active' ? confirmation.amount : null,
          confirmed: confirmation?.kind === 'active',
          revocable: confirmation?.kind === 'active',
          // The server can only downgrade a token to unverified; the bundled list alone can vouch for it.
          tokenListed:
            record.tokenListed !== false && findListedToken(chainId, record.token) !== undefined,
          risk: riskOf(risk, record.approvedAtMs, now, age),
          symbol: info.symbol,
          decimals: info.decimals,
        }),
      ];
    });
  }

  function publish(): void {
    state.set((previous) => ({
      ...previous,
      chains: deps.chains().map((chain) => {
        const entry = dataFor(chain.id);
        return {
          chainId: chain.id,
          name: chain.name,
          status: entry.status,
          rows: rowsOf(chain.id),
          riskComplete: entry.riskComplete,
          cached: entry.cached,
          updatedAtMs: entry.atMs,
        };
      }),
    }));
  }

  function persist(chainId: number): void {
    const entry = dataFor(chainId);
    if (entry.toBlock === null || entry.atMs === null) return;
    const live = entry.records.filter(
      (record) =>
        entry.confirmations.get(`${String(chainId)}|${recordKey(record)}`)?.kind !== 'gone',
    );
    const kept = [...live]
      .sort((a, b) => (a.blockNumber > b.blockNumber ? -1 : a.blockNumber < b.blockNumber ? 1 : 0))
      .slice(0, maxStoredRecords);
    const snapshot: ApprovalsSnapshot = {
      chainId,
      account: deps.account,
      walletId: deps.walletId,
      records: kept,
      risk: entry.risk.filter((item) => kept.some((record) => record.spender === item.spender)),
      toBlock: entry.toBlock,
      headBlock: entry.headBlock,
      atMs: entry.atMs,
      ...(entry.sweptAtMs === null ? {} : { sweptAtMs: entry.sweptAtMs }),
      ...(entry.settledThrough === null ? {} : { settledThrough: entry.settledThrough }),
      ...(entry.baseline === null ? {} : { baseline: entry.baseline }),
    };
    if (deps.store === false) return;
    deps.persona.set((persona) => ({
      ...persona,
      approvals: { ...persona.approvals, [snapshotKey(chainId)]: snapshot },
    }));
  }

  function readers(chain: SupportedChain): readonly ChainReader[] {
    return deps.access.display(chain, 2);
  }

  async function headOf(live: readonly ChainReader[]): Promise<bigint | null> {
    for (const reader of live) {
      try {
        return (await reader.head()).number;
      } catch {
        // Try the next endpoint.
      }
    }
    return null;
  }

  async function resolveTokens(
    chain: SupportedChain,
    records: readonly ApprovalRecord[],
  ): Promise<void> {
    const live = readers(chain);
    const wanted = new Set<string>();
    for (const record of records) {
      const key = `${String(chain.id)}:${record.token.toLowerCase()}`;
      if (infos.has(key) || findListedToken(chain.id, record.token) !== undefined) continue;
      if (wanted.has(key)) continue;
      wanted.add(key);
      for (const reader of live) {
        try {
          const meta = await reader.tokenMetadata(record.token);
          if (meta !== null) {
            infos.set(key, { symbol: meta.symbol, decimals: meta.decimals });
          }
          break;
        } catch {
          // Metadata is display only: a later pass tries again.
        }
      }
    }
  }

  async function confirm(chain: SupportedChain, records: readonly ApprovalRecord[]): Promise<void> {
    const entry = dataFor(chain.id);
    const results = await confirmApprovals(
      readers(chain),
      deps.account,
      records,
      Math.floor(deps.nowMs() / 1000),
    );
    records.forEach((record, at) => {
      const result = results[at];
      if (result !== undefined) {
        entry.confirmations.set(`${String(chain.id)}|${recordKey(record)}`, result);
      }
    });
  }

  function merge(entry: ApprovalChangeInput): void {
    const byKey = new Map(entry.target.records.map((record) => [recordKey(record), record]));
    for (const record of entry.incoming) byKey.set(recordKey(record), record);
    entry.target.records = [...byKey.values()];
    const riskBySpender = new Map(entry.target.risk.map((item) => [item.spender, item]));
    for (const item of entry.risk) riskBySpender.set(item.spender, item);
    entry.target.risk = [...riskBySpender.values()];
  }

  function allowancesOf(chainId: number, records: readonly ApprovalRecord[]): ScannedAllowance[] {
    return records.flatMap((record) =>
      record.standard === 'erc20' && record.amount !== null
        ? [
            {
              chainId,
              token: record.token,
              spender: record.spender,
              amount: record.amount,
              blockNumber: record.blockNumber,
            },
          ]
        : [],
    );
  }

  // Padding scans take this same path, so their request count and timing match a real wallet's.
  async function fetchPage(query: ApprovalsQuery): Promise<ApprovalsResult> {
    const gate = gateFor(deps.fetchPage);
    let result = await gate.run(() => deps.fetchPage(query));
    for (let tries = 1; tries < pageTries; tries += 1) {
      if (result.ok || result.reason !== 'rate-limited') break;
      // The wait happens outside the gate so a backed-off chain does not hold up the others.
      await deps.sleep(Math.min(retryBaseMs * 2 ** (tries - 1), retryCapMs));
      result = await gate.run(() => deps.fetchPage(query));
    }
    return result;
  }

  /** A scan checks it was not dropped after every wait: one past its deadline must not overwrite a newer status. */
  async function scan(chain: SupportedChain, run: ScanRun): Promise<void> {
    const entry = dataFor(chain.id);
    entry.status = entry.records.length === 0 && entry.toBlock === null ? 'loading' : entry.status;
    publish();

    const live = readers(chain);
    const head = await headOf(live);
    if (dropped(run)) return;
    if (head === null) {
      entry.status = 'offline';
      publish();
      return;
    }
    entry.headBlock = head;
    const previous = entry.baseline;
    // The server fills old history from block-explorer indexes, and one that lagged can leave a gap
    // behind the cursor. Reading from the first block again now and then closes it. The read keeps
    // its own place, so the saved cursor and the rows already found stay as they are if it stops.
    let cursor =
      entry.toBlock !== null &&
      (entry.sweptAtMs === null || deps.nowMs() - entry.sweptAtMs >= sweepEveryMs)
        ? null
        : entry.toBlock;
    const fromStart = cursor === null;

    // What the chain says now comes first, so a grant revoked elsewhere never shows.
    if (entry.records.length > 0) {
      await resolveTokens(chain, entry.records);
      await confirm(chain, entry.records);
      if (dropped(run)) return;
      publish();
    }

    for (let pages = 0; pages < maxPages; pages += 1) {
      const from = cursor === null ? 0n : cursor + 1n;
      if (cursor !== null && from > head && pages === 0) {
        entry.status = 'ready';
        break;
      }
      const result = await fetchPage({
        chainId: chain.id,
        owner: deps.account,
        fromBlock: from,
        headBlock: head,
      });
      if (dropped(run)) return;
      if (!result.ok) {
        backend.failed += 1;
        // The chain head was just read, so the phone is online: a server that cannot be reached
        // is unavailable, and calling it offline would blame the user's connection.
        entry.status = 'unavailable';
        break;
      }
      backend.answered += 1;
      const { page } = result;
      await resolveTokens(chain, page.approvals);
      await confirm(chain, page.approvals);
      if (dropped(run)) return;
      merge({ target: entry, incoming: page.approvals, risk: page.risk });
      // One incomplete page leaves the whole scan incomplete; a later page cannot undo it.
      entry.riskComplete = entry.riskComplete && page.riskComplete;
      const progressed = cursor === null || page.toBlock > cursor;
      cursor = page.toBlock;
      if (entry.toBlock === null || page.toBlock > entry.toBlock) entry.toBlock = page.toBlock;
      entry.headBlock = page.headBlock;
      entry.atMs = deps.nowMs();
      entry.cached = false;
      persist(chain.id);
      run.pages += 1;
      entry.status = page.hasMore && progressed ? 'backfilling' : 'ready';
      publish();
      if (!page.hasMore || !progressed) break;
    }
    if (entry.status === 'ready') {
      const current = allowancesOf(chain.id, entry.records);
      deps.onScanned?.(chain.id, previous, current);
      entry.baseline = current;
      if (fromStart) {
        // A finished read from block zero is the only proof of where history ends, so it replaces
        // a cursor that an earlier bad page may have pushed ahead of the chain.
        if (cursor !== null) entry.toBlock = cursor;
        entry.sweptAtMs = deps.nowMs();
      }
      entry.settledThrough = entry.toBlock;
      persist(chain.id);
    }
    publish();
  }

  // The deadline counts time without a new page, so a first backfill of many pages can finish while a stuck
  // scan cannot hold the network in its loading state. A scan past its deadline is dropped, and a retry starts
  // a fresh one rather than waiting on it.
  async function withDeadline(chainId: number, work: Promise<void>, run: ScanRun): Promise<void> {
    const startTimer = deps.scanTimeout;
    if (startTimer === undefined) return work;
    const deadline = async (): Promise<void> => {
      for (;;) {
        const seen = run.pages;
        const timer = startTimer(scanDeadlineMs);
        run.cancel = () => {
          timer.cancel();
        };
        await timer.expired;
        if (dropped(run)) return;
        if (run.pages === seen) break;
      }
      run.alive = false;
      const entry = dataFor(chainId);
      if (entry.status === 'ready') return;
      entry.status = 'unavailable';
      backend.failed += 1;
      publish();
    };
    return Promise.race([work, deadline()]).finally(() => {
      run.cancel();
    });
  }

  function scanOnce(chainId: number): Promise<void> {
    const running = inflight.get(chainId);
    if (running !== undefined) return running;
    const chain = chainOf(chainId);
    if (chain === undefined) return Promise.resolve();
    const run: ScanRun = { alive: true, pages: 0, cancel: () => undefined };
    const work = scan(chain, run)
      .catch(() => {
        if (dropped(run)) return;
        dataFor(chainId).status = 'unavailable';
        publish();
      })
      .finally(() => {
        run.alive = false;
      });
    const task: Promise<void> = withDeadline(chainId, work, run).finally(() => {
      if (inflight.get(chainId) === task) inflight.delete(chainId);
    });
    inflight.set(chainId, task);
    return task;
  }

  async function load(): Promise<void> {
    backend.answered = 0;
    backend.failed = 0;
    publish();
    const queue = deps.chains().map((chain) => chain.id);
    const workers = Array.from(
      { length: Math.min(maxConcurrentChains, queue.length) },
      async () => {
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
          if (backend.answered === 0 && backend.failed >= backendDownAfter) {
            // Cached rows stay; the network is marked as not checked without another wait.
            dataFor(next).status = 'unavailable';
            publish();
            continue;
          }
          await scanOnce(next);
        }
      },
    );
    await Promise.all(workers);
  }

  function setRevoking(key: string, on: boolean): void {
    state.set((previous) => {
      const next = new Set(previous.revoking);
      if (on) next.add(key);
      else next.delete(key);
      return { ...previous, revoking: next };
    });
  }

  function notify(notice: Notice): void {
    state.set((previous) => ({ ...previous, notice }));
  }

  async function watchRevoke(
    chain: SupportedChain,
    hash: `0x${string}`,
    record: ApprovalRecord,
    symbol: string,
    permits: 'cancelled' | 'not-cancelled' | undefined,
  ): Promise<void> {
    for (let poll = 0; poll < receiptPolls; poll += 1) {
      await deps.sleep(receiptPollMs);
      let receipt = null;
      for (const reader of readers(chain)) {
        try {
          receipt = await reader.receipt(hash);
          if (receipt !== null) break;
        } catch {
          // The next endpoint may have it.
        }
      }
      if (receipt === null) continue;
      if (receipt.status === 'reverted') {
        notify({ kind: 'revoke-failed' });
        return;
      }
      const entry = dataFor(chain.id);
      await confirm(chain, [record]);
      const result = entry.confirmations.get(`${String(chain.id)}|${recordKey(record)}`);
      if (result?.kind === 'gone') {
        persist(chain.id);
        notify({
          kind: 'revoked',
          spender: record.spender,
          symbol,
          chainId: chain.id,
          token: record.token,
          ...(permits === undefined ? {} : { permits }),
        });
      } else {
        notify({ kind: 'revoke-failed' });
      }
      return;
    }
    // Never seen on chain: dropped from the pool, so the grant is still live.
    notify({ kind: 'revoke-failed' });
  }

  async function revoke(row: ApprovalRow): Promise<void> {
    if (state.get().revoking.has(row.key)) return;
    const chain = chainOf(row.chainId);
    const entry = dataFor(row.chainId);
    const record = entry.records.find(
      (item) => `${String(row.chainId)}|${recordKey(item)}` === row.key,
    );
    if (chain === undefined || record === undefined) return;
    // The row object comes from the caller; the chain read held here is what decides.
    if (entry.confirmations.get(row.key)?.kind !== 'active') {
      notify({ kind: 'not-revocable' });
      return;
    }
    setRevoking(row.key, true);
    state.set((previous) => ({ ...previous, notice: null }));
    try {
      const result = await executeRevoke(
        { access: deps.access, persona: deps.persona, nowMs: deps.nowMs, ...deps.revoke },
        { chain, from: deps.account, walletId: deps.walletId, record, symbol: row.symbol },
      );
      switch (result.kind) {
        case 'sent':
          await watchRevoke(chain, result.hash, record, row.symbol, result.permits);
          break;
        case 'short-of-fee':
          notify({ kind: 'short-of-fee', chainId: chain.id, shortfall: result.shortfall });
          break;
        case 'unreachable':
          notify({ kind: 'revoke-offline' });
          break;
        case 'sources-disagree':
          notify({ kind: 'sources-disagree' });
          break;
        case 'unavailable':
        case 'broadcast-failed':
          notify({ kind: 'revoke-failed' });
          break;
        case 'cancelled':
        case 'locked':
        case 'blocked':
          // The sheet already told the user what happened.
          break;
      }
    } finally {
      setRevoking(row.key, false);
      publish();
    }
  }

  async function limit(row: ApprovalRow, amount: bigint): Promise<void> {
    if (state.get().revoking.has(row.key)) return;
    const chain = chainOf(row.chainId);
    const record = dataFor(row.chainId).records.find(
      (item) => `${String(row.chainId)}|${recordKey(item)}` === row.key,
    );
    if (chain === undefined || record === undefined) return;
    if (deps.limit === undefined) {
      notify({ kind: 'limit-failed' });
      return;
    }
    setRevoking(row.key, true);
    state.set((previous) => ({ ...previous, notice: null }));
    try {
      const result = await executeLimit(
        {
          access: deps.access,
          persona: deps.persona,
          nowMs: deps.nowMs,
          ...deps.revoke,
          limit: deps.limit,
        },
        {
          chain,
          from: deps.account,
          walletId: deps.walletId,
          record,
          symbol: row.symbol,
          decimals: row.decimals,
          amount,
        },
      );
      switch (result.kind) {
        case 'sent':
          notify({
            kind: 'limited',
            spender: record.spender,
            symbol: row.symbol,
            amount,
            decimals: row.decimals,
            chainId: chain.id,
            token: record.token,
          });
          break;
        case 'short-of-fee':
          notify({ kind: 'short-of-fee', chainId: chain.id, shortfall: result.shortfall });
          break;
        case 'unreachable':
          notify({ kind: 'revoke-offline' });
          break;
        case 'sources-disagree':
          notify({ kind: 'sources-disagree' });
          break;
        case 'unavailable':
        case 'broadcast-failed':
          notify({ kind: 'limit-failed' });
          break;
        case 'cancelled':
        case 'locked':
        case 'blocked':
          // The sheet already told the user what happened.
          break;
      }
    } finally {
      setRevoking(row.key, false);
      publish();
    }
  }

  return {
    state,
    load,
    retry: (chainId) => scanOnce(chainId),
    revoke,
    limit,
    dismissNotice: () => {
      state.set((previous) => ({ ...previous, notice: null }));
    },
  };
}

interface ApprovalChangeInput {
  target: ChainData;
  incoming: readonly ApprovalRecord[];
  risk: readonly SpenderRisk[];
}
