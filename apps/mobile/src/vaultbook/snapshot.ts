import type { Address } from 'viem';

import { vaultNews } from '../alerts/state';
import { readBalance, readFees, readTokenBalances } from '../rpc/crossCheck';
import { listedTokensFor } from '../tokens/lists';
import { maxFeePerGas as feeCap } from '../send/fees';
import { saveVault } from '../store/persona';
import { verifyVault } from '../vaults/chainRead';
import { findCreationBlock } from '../vaults/creationBlock';
import { shuffled } from '../vaults/padding';
import { loadQueue, queueMemoryFor, type QueueLoad } from '../vaults/queue';
import { recordFor } from '../vaults/slots';
import { vaultReadSlots, type VaultRecord } from '../vaults/types';
import { emptyBook } from './bookStore';
import { vaultPair } from './chain';
import { sleeper, type AdapterDeps } from './deps';
import { summarizeBook } from './mapBook';
import { vaultNetwork, vaultChainId } from './network';
import { bookRecord } from './records';
import { normalId, toBookView, vaultAt, type HeldVault } from './signerBook';
import type { HeldToken, Outcome, QueuedWithdrawal, VaultReading, VaultsSnapshot } from './types';

const pollMs = 30_000;
// Screens that mount together share one read instead of each asking the network.
const freshMs = 4_000;
/** One more look after a failed read; long enough for a busy signer or node to settle. */
const retryAfterMs = 1_500;
/** A start the nodes could not name is looked for again after this long, not on every poll. */
const startRetryMs = 300_000;

function queueOf(load: QueueLoad): QueuedWithdrawal[] | null {
  if (load.kind !== 'ok') return null;
  return load.items
    .filter((item) => item.status !== 'expired')
    .map((item) => ({
      nonce: item.nonce,
      value: item.fields.value,
      to: item.fields.to,
      readyAt: Number(item.unlocksAt),
    }));
}

export interface Snapshotter {
  snapshot(): Promise<Outcome<VaultsSnapshot>>;
  subscribe(listener: () => void): () => void;
  /** Tells every open screen to read again, after something here changed a vault. */
  changed(): void;
  /** Drops what was read, so the next snapshot asks the network. */
  forget(): void;
}

/**
 * Reads the book and, for every vault slot in a random order, the chain. A real vault and a pad
 * vault are read the same way and only the real answers are kept, so the reads do not tell a
 * persona with vaults from one without. What an unreachable chain could not answer keeps its last
 * reading, shown as offline.
 */
export function createSnapshotter(deps: AdapterDeps): Snapshotter {
  const readings = new Map<string, VaultReading>();
  const mismatched = new Set<string>();
  const listeners = new Set<() => void>();
  let last: { at: number; value: VaultsSnapshot } | null = null;
  let running: Promise<Outcome<VaultsSnapshot>> | null = null;
  // What the screens were last handed, so a periodic read only speaks up when it saw something else.
  let shown = '';
  let lastFee: bigint | null = null;
  let checkedAt: number | null = null;
  let stopTimer: (() => void) | null = null;
  let stopNews: (() => void) | null = null;

  const sleep = sleeper(deps);
  // Where each vault began. Remembered in the persona once found, because the search is dozens of
  // reads on public nodes; one the nodes could not name is looked for again after a while.
  const failedStarts = new Map<string, number>();
  const searching = new Map<string, Promise<bigint | null>>();

  const startKey = (safe: string): string => `${String(vaultChainId)}:${safe.toLowerCase()}`;

  function startOf(safe: string): Promise<bigint | null> {
    const id = startKey(safe);
    const stored = deps.persona.get().vaultStarts[id];
    if (stored !== undefined) return Promise.resolve(BigInt(stored));
    const failedAt = failedStarts.get(id);
    if (failedAt !== undefined && deps.nowMs() - failedAt < startRetryMs) {
      return Promise.resolve(null);
    }
    const running = searching.get(id);
    if (running !== undefined) return running;
    const pair = vaultPair(deps.access);
    if (pair === null) return Promise.resolve(null);
    const started = findCreationBlock(pair, safe as Address)
      .then((block) => {
        if (block === null) {
          failedStarts.set(id, deps.nowMs());
          return null;
        }
        deps.persona.set((persona) => ({
          ...persona,
          vaultStarts: { ...persona.vaultStarts, [id]: block.toString() },
        }));
        return block;
      })
      .finally(() => {
        searching.delete(id);
      });
    searching.set(id, started);
    return started;
  }

  const creationBlockOf = (record: VaultRecord): Promise<bigint | null> =>
    startOf(record.config.safe);

  let remembering = false;
  /**
   * Looks up the start of every slot, pads included, after the read has answered. A pad's start is
   * never used, but the searches and what they leave in the persona must not tell a persona with
   * vaults from one without, so every slot gets the same one.
   */
  async function rememberStarts(safes: readonly string[]): Promise<void> {
    if (remembering) return;
    remembering = true;
    try {
      for (const safe of shuffled(safes, deps.random)) await startOf(safe);
    } finally {
      remembering = false;
    }
  }

  async function verifyProvisional(held: readonly HeldVault[]): Promise<boolean> {
    const pair = vaultPair(deps.access);
    if (pair === null) return false;
    let moved = false;
    for (const entry of held) {
      if (entry.vault.state.kind !== 'provisional') continue;
      const record = bookRecord(deps.persona.get(), entry);
      const id = normalId(entry.vault.pairingId);
      const check = await verifyVault(pair, deps.vaultCore, record.config);
      if (check.kind === 'mismatch' && check.field !== 'notDeployed') {
        mismatched.add(id);
        continue;
      }
      if (check.kind !== 'protected') continue;
      const confirmed = await deps.vault.pairVerified(String(vaultChainId), record.config.safe, [
        ...check.evidence,
      ]);
      if (confirmed.status !== 'ok') continue;
      mismatched.delete(id);
      moved = true;
      const createdBlock = deps.persona.get().vaultStarts[startKey(record.config.safe)];
      deps.persona.set((persona) =>
        saveVault(persona, {
          ...record,
          createdBlock: createdBlock === undefined ? 0n : BigInt(createdBlock),
          createdAtMs: deps.nowMs(),
        }),
      );
    }
    return moved;
  }

  interface PlannedSlot {
    chainId: string;
    safe: string;
    delay: string;
    real: boolean;
  }

  /** The slots to read: the signer's plan, or only the real vaults when the plan is not available. */
  async function planSlots(held: readonly HeldVault[]): Promise<readonly PlannedSlot[]> {
    const plan = await deps.vault.bookSlotPlan(String(vaultChainId));
    return plan.status === 'ok'
      ? plan.slots
      : held.map((entry) => ({
          chainId: entry.vault.vault.chainId,
          safe: entry.vault.vault.safe,
          delay: entry.vault.vault.delay,
          real: true,
        }));
  }

  async function readSlots(
    held: readonly HeldVault[],
    planned: Promise<readonly PlannedSlot[]>,
  ): Promise<boolean> {
    const pair = vaultPair(deps.access);
    if (pair === null) return false;
    const slots = await planned;
    const memory = queueMemoryFor(deps.book);
    let answered = false;
    // Every slot is asked together, in a random order: the requests are the same as one after
    // the other, but the wait is that of one slot, not four.
    const readSlot = async (slot: (typeof slots)[number]): Promise<void> => {
      const entry = held.find(
        (candidate) => candidate.vault.vault.safe.toLowerCase() === slot.safe.toLowerCase(),
      );
      const record: VaultRecord =
        slot.real && entry !== undefined
          ? bookRecord(deps.persona.get(), entry)
          : recordFor({
              chainId: vaultChainId,
              safe: slot.safe as Address,
              delay: slot.delay as Address,
            });
      const [queue, balance] = await Promise.all([
        loadQueue(
          {
            pair,
            core: deps.vaultCore,
            vaultQueue: deps.backend.vaultQueue,
            sleep,
            memory,
            creationBlock: creationBlockOf,
          },
          record,
        ),
        readBalance(pair, record.config.safe),
      ]);
      // Decoy slots are read the same way, so the reads do not tell a real vault from a decoy.
      const inVault = await heldTokens(pair, record.config.safe, balance);
      if (!slot.real || entry === undefined) return;
      const waiting = queueOf(queue);
      if (waiting === null || balance.kind === 'unavailable') return;
      readings.set(normalId(entry.vault.pairingId), {
        queue: waiting,
        readAt: Math.floor(deps.nowMs() / 1000),
        balance: balance.value,
        tokens: inVault,
      });
      answered = true;
    };
    await Promise.all(shuffled(slots, deps.random).map(readSlot));
    void rememberStarts(slots.map((slot) => slot.safe));
    return answered;
  }

  async function heldTokens(
    pair: NonNullable<ReturnType<typeof vaultPair>>,
    safe: Address,
    native: Awaited<ReturnType<typeof readBalance>>,
  ): Promise<HeldToken[]> {
    if (native.kind === 'unavailable' || native.blockNumber === undefined) return [];
    const listed = listedTokensFor(vaultChainId);
    const amounts = await readTokenBalances(
      pair,
      safe,
      listed.map((token) => token.address),
      native.blockNumber,
    );
    return listed.flatMap((token, at) => {
      const balance = amounts[at];
      return balance === null || balance === undefined || balance === 0n
        ? []
        : [
            {
              address: token.address,
              symbol: token.symbol,
              name: token.name,
              decimals: token.decimals,
              balance,
            },
          ];
    });
  }

  /**
   * The fee and the balance of each real payer, padded with pad vaults' addresses to as many
   * balances as there are slots, in a random order, so a persona with no vault asks for the same.
   */
  async function payerBalances(
    held: readonly HeldVault[],
    planned: Promise<readonly PlannedSlot[]>,
  ): Promise<{
    balance: bigint | null;
    perStop: bigint;
  }> {
    const pair = vaultPair(deps.access);
    if (pair === null) return { balance: null, perStop: 0n };
    const fees = await readFees(pair);
    if (fees.kind !== 'unavailable') {
      lastFee = feeCap(fees.value.baseFee, fees.value.priorityFee);
    }
    const payers = held
      .filter((entry) => entry.vault.state.kind !== 'inactive')
      .map((entry) => ({
        address: (entry.vault.role === 'owner'
          ? entry.vault.vault.owner
          : entry.vault.vault.guardian) as Address,
        real: true,
      }));
    const decoys = (await planned)
      .filter((slot) => !slot.real)
      .slice(0, Math.max(0, vaultReadSlots - payers.length))
      .map((slot) => ({ address: slot.safe as Address, real: false }));
    const reads = await Promise.all(
      shuffled([...payers, ...decoys], deps.random).map(async (payer) => ({
        real: payer.real,
        balance: await readBalance(pair, payer.address),
      })),
    );
    let lowest: bigint | null = null;
    for (const { real, balance } of reads) {
      if (!real) continue;
      if (balance.kind === 'unavailable') return { balance: null, perStop: perStop() };
      if (lowest === null || balance.value < lowest) lowest = balance.value;
    }
    return { balance: lowest, perStop: perStop() };
  }

  function perStop(): bigint {
    if (lastFee === null) return 0n;
    const floor = deps.vaultCore.guardianGasFloor(vaultChainId, lastFee);
    return floor === null ? 0n : floor / 3n;
  }

  async function read(): Promise<Outcome<VaultsSnapshot>> {
    const state = await deps.book.refresh();
    if (state.status === 'failed' && state.book === emptyBook) {
      return { ok: false, reason: 'unavailable' };
    }
    const health = await deps.vault.bookHealth();
    if (health.status === 'failed') return { ok: false, reason: 'unavailable' };

    const held = state.book.vaults.flatMap((entry) => {
      const found = vaultAt(state.book, entry.pairingId);
      return found === null ? [] : [found];
    });
    let book = state.book;
    if (await verifyProvisional(held)) book = (await deps.book.refresh()).book;
    const current = book.vaults.flatMap((entry) => {
      const found = vaultAt(book, entry.pairingId);
      return found === null ? [] : [found];
    });
    // The payers' balances do not depend on the slots, so they are read while the slots are.
    const planned = planSlots(current);
    const [fresh, gas] = await Promise.all([
      readSlots(current, planned),
      payerBalances(current, planned),
    ]);
    const online = vaultPair(deps.access) !== null;

    const lists = summarizeBook(toBookView(book), readings);
    const mark = (list: typeof lists.owned) =>
      list.map((summary) => {
        if (mismatched.has(summary.id)) return { ...summary, status: 'mismatch' as const };
        if (online && summary.readAt === null && summary.status === 'quiet') {
          return { ...summary, status: 'not-reachable' as const };
        }
        return summary;
      });
    if (online && (fresh || current.length === 0)) checkedAt = Math.floor(deps.nowMs() / 1000);
    const limits = deps.vault.vaultLimits();
    return {
      ok: true,
      value: {
        owned: mark(lists.owned),
        guarded: mark(lists.guarded),
        limits: { owned: limits.owned, guarded: limits.guarded },
        network: vaultNetwork(),
        health: health.status === 'conversion_failed' ? 'conversion-failed' : 'ok',
        gas,
        offline: !online || (current.length > 0 && !fresh),
        checkedAt,
      },
    };
  }

  const signatureOf = (value: VaultsSnapshot): string =>
    JSON.stringify(
      [...value.owned, ...value.guarded].map((entry) => [
        entry.id,
        entry.status,
        entry.balance?.toString() ?? null,
        entry.queue.map((item) => item.nonce.toString()),
      ]),
    ) +
    value.offline.toString() +
    value.health;

  function notify(): void {
    for (const listener of listeners) listener();
  }

  async function poll(): Promise<void> {
    const result = await snapshot(true);
    if (!result.ok) return;
    if (signatureOf(result.value) !== shown) notify();
  }

  function snapshot(force = false): Promise<Outcome<VaultsSnapshot>> {
    if (running !== null) return running;
    if (!force && last !== null && deps.nowMs() - last.at < freshMs) {
      return Promise.resolve({ ok: true, value: last.value });
    }
    const started = read()
      .then((result) => {
        if (result.ok) {
          last = { at: deps.nowMs(), value: result.value };
        }
        return result;
      })
      .finally(() => {
        running = null;
      });
    running = started;
    return started;
  }

  const every =
    deps.every ??
    ((run: () => void, ms: number) => {
      const timer = setInterval(run, ms);
      return () => {
        clearInterval(timer);
      };
    });

  return {
    async snapshot() {
      let result = await snapshot();
      // A read that fails right after a screen opens is often a busy signer or a slow node, so
      // look once more after a short wait before telling the person the vaults are unavailable.
      if (!result.ok) {
        await sleep(retryAfterMs);
        result = await snapshot(true);
      }
      if (result.ok) shown = signatureOf(result.value);
      return result;
    },
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        stopTimer = every(() => {
          void poll();
        }, pollMs);
        // A stop on the guardian's phone reaches this one as an alert, so look again at once.
        let news = vaultNews(deps.persona.get().alerts);
        stopNews = deps.persona.subscribe(() => {
          const next = vaultNews(deps.persona.get().alerts);
          if (next === news) return;
          news = next;
          void poll();
        });
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stopTimer?.();
          stopNews?.();
          stopTimer = null;
          stopNews = null;
        }
      };
    },
    changed() {
      last = null;
      notify();
    },
    forget() {
      last = null;
    },
  };
}
