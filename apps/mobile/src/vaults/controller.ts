import type { Address, Hex } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { maxFeePerGas as feeCap } from '../send/fees';
import type { VaultSigner } from '../signing/native';
import type { TransactionSigner } from '../signing/signer';
import {
  clearPendingVault,
  saveVault,
  setPendingVault,
  updateVault,
  type PersonaData,
} from '../store/persona';
import { createStore, type Store } from '../store/store';
import type { WalletAccount } from '../wallet/services';
import { awaitReceipt, receiptPollMs } from './chainRead';
import type { VaultCore } from './core';
import {
  sendTopUp,
  sendVaultOperation,
  type OperationDeps,
  type OperationResult,
  type VaultOperation,
} from './operations';
import { keepReadable, type QueueLoad, type QueueMemory } from './queue';
import { readSlots, type SlotRead } from './slots';
import type { VaultQueueQuery, VaultQueueResult } from './serverQueue';
import { checkDeployed, checkSetup, startSetup, type SetupStart } from './setup';
import {
  vaultReadSlots,
  type CooldownHours,
  type PendingVault,
  type VaultField,
  type VaultRecord,
} from './types';

export type VaultStage =
  | { kind: 'none' }
  /** The creation transaction is being signed or sent. */
  | { kind: 'creating' }
  /**
   * Waiting for the receipt and the check against the chain. The hash is null when the app was
   * closed before it learned one and is looking for the vault at its predicted address.
   */
  | { kind: 'confirming'; hash: Hex | null }
  /** A creation was signed but the chain does not show it. Nothing is resent unless the user starts again. */
  | { kind: 'unfinished' }
  /** The chain does not hold what was planned. The vault is never used. */
  | { kind: 'mismatch'; field: VaultField }
  | { kind: 'ready' };

export type VaultNotice =
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'offline' }
  | { kind: 'failed' }
  /** The phone already holds as many vaults as it has slots for. */
  | { kind: 'full' }
  | { kind: 'reverted' }
  | { kind: 'would-fail'; reason: string | null }
  | { kind: 'short-of-funds'; shortfall: bigint }
  | { kind: 'sent'; what: 'queue' | 'execute' | 'clear-expired' | 'top-up' | 'setup'; hash: Hex };

export interface VaultState {
  stage: VaultStage;
  record: VaultRecord | null;
  /** Null until the first read; `loading` is true while a read is running. */
  queue: QueueLoad | null;
  loading: boolean;
  busy: boolean;
  /** Wei the guardian account holds, or null when it could not be read. */
  guardianBalance: bigint | null;
  /** Wei the guardian needs for a few cancels at today's fee; null when it could not be priced. */
  guardianGasFloor: bigint | null;
  notice: VaultNotice | null;
}

export interface VaultControllerDeps {
  chain: SupportedChain;
  account: WalletAccount;
  access: ChainAccess;
  vaultCore: VaultCore;
  vaultSigner: VaultSigner;
  signer: TransactionSigner;
  /** Asks the backend to simulate a call. Without a verdict the core holds the sheet. */
  verdict?: NonNullable<OperationDeps['verdict']>;
  risk?: NonNullable<OperationDeps['risk']>;
  riskSubjects?: NonNullable<OperationDeps['riskSubjects']>;
  persona: Store<PersonaData>;
  vaultQueue: (query: VaultQueueQuery) => Promise<VaultQueueResult>;
  queueMemory?: QueueMemory;
  vaultWatch: (vault: { chainId: number; safe: Address; delay: Address }) => Promise<boolean>;
  randomSalt: () => Hex;
  /** Order of the vault slot reads; a secure shuffle unless a test fixes it. */
  random?: () => number;
  nowMs: () => number;
  /** Delay between receipt checks; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * The creation reverted or the chain holds something else than planned. The vault's addresses
   * come from its salt, so a salt the guardian already joined with would end the same way each
   * time, for instance when someone deployed the same Safe first. The caller drops it.
   */
  onSetupFailed?: () => void;
  /** The chain holds the vault as planned, so the signer can keep its pin for good. `evidence` is what the core accepted. */
  onSetupVerified?: (config: VaultRecord['config'], evidence: readonly Hex[]) => void;
}

export interface VaultController {
  state: Store<VaultState>;
  setup: (input: {
    guardian: Address;
    guardianLabel: string;
    cooldownHours: CooldownHours;
    salt?: Hex;
  }) => Promise<void>;
  refresh: () => Promise<void>;
  /**
   * Picks up a creation that was signed before the app closed: reads it from the chain and
   * verifies it. It only reads, so it never sends a second transaction.
   */
  resume: () => Promise<void>;
  queue: (item: Parameters<VaultCore['queueCall']>[1]) => Promise<void>;
  execute: (item: Parameters<VaultCore['executeCall']>[1]) => Promise<void>;
  clearExpired: () => Promise<void>;
  topUp: (amount: bigint) => Promise<void>;
  /** Wei the setup would send to the guardian, or null when the core refuses the plan. */
  reserveFor: (guardian: Address, hours: CooldownHours) => bigint | null;
  markTested: () => void;
  dismissNotice: () => void;
  /** Forgets an unfinished or mismatched vault attempt and returns to the start. */
  reset: () => void;
}

const confirmAttempts = 60;
// Reads of the vault after a mined change, until the Delay's counters show it.
const settleAttempts = 5;
// After a restart the transaction is either mined by now or most likely lost, so a short wait is enough.
const resumeAttempts = 10;

function recordOf(deps: VaultControllerDeps): VaultRecord | null {
  return deps.persona.get().vaults.find((entry) => entry.config.chainId === deps.chain.id) ?? null;
}

function pendingOf(deps: VaultControllerDeps): PendingVault | null {
  return (
    deps.persona
      .get()
      .pendingVaults.find(
        (entry) =>
          entry.config.chainId === deps.chain.id &&
          entry.config.owner.toLowerCase() === deps.account.address.toLowerCase(),
      ) ?? null
  );
}

function noticeOf(result: SetupStart | OperationResult): VaultNotice | null {
  switch (result.kind) {
    case 'cancelled':
    case 'locked':
      return { kind: result.kind };
    case 'blocked':
      return { kind: 'blocked', reasons: result.reasons };
    case 'would-fail':
      return { kind: 'would-fail', reason: result.reason };
    case 'short-of-funds':
      return { kind: 'short-of-funds', shortfall: result.shortfall };
    case 'short-of-fee':
      return { kind: 'short-of-funds', shortfall: result.shortfall };
    case 'unreachable':
      return { kind: 'offline' };
    case 'refused':
    case 'unavailable':
    case 'broadcast-failed':
      return { kind: 'failed' };
    case 'sent':
      return null;
  }
}

/**
 * Everything the vault tab does, one step at a time. A vault is only stored, and only shown
 * as protected, after the core accepted what two chain sources returned for it.
 */
/** The Delay's two counters, which every queue, release and cancel changes. */
function counters(queue: QueueLoad | null): string | null {
  if (queue === null || queue.kind === 'unavailable') return null;
  return `${queue.state.queueNonce.toString()}:${queue.state.txNonce.toString()}`;
}

export function createVaultController(deps: VaultControllerDeps): VaultController {
  const initial = recordOf(deps);
  const interrupted = initial === null ? pendingOf(deps) : null;
  const state = createStore<VaultState>({
    stage:
      initial !== null
        ? { kind: 'ready' }
        : interrupted === null
          ? { kind: 'none' }
          : { kind: 'confirming', hash: interrupted.hash },
    record: initial,
    queue: null,
    loading: false,
    busy: false,
    guardianBalance: null,
    guardianGasFloor: null,
    notice: null,
  });
  const sleep =
    deps.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));
  const patch = (change: Partial<VaultState>): void => {
    state.set((previous) => ({ ...previous, ...change }));
  };
  // A guardian replacement writes the vault from another screen while this tab's controller lives on,
  // so the shown record must follow the stored one or the handover notice never appears.
  deps.persona.subscribe(() => {
    const shown = state.get().record;
    const stored = recordOf(deps);
    if (shown === null || stored === null || stored === shown) return;
    if (
      stored.handoverPending !== shown.handoverPending ||
      stored.guardianLabel !== shown.guardianLabel ||
      stored.config.guardian !== shown.config.guardian
    ) {
      patch({ record: stored });
      // A read that began for the old record is dropped, so ask again for the new one.
      void refresh();
    }
  });
  // True while a creation is being watched, so a resume never runs alongside a live setup.
  let watching = false;

  const forgetPending = (safe: string): void => {
    deps.persona.set((persona) => clearPendingVault(persona, safe));
  };

  // Reads can take long on public nodes and overlap; one must never replace what a read that
  // started after it has already shown.
  let startedReads = 0;
  let shownRead = 0;

  async function refresh(): Promise<void> {
    startedReads += 1;
    const read = startedReads;
    const record = state.get().record;
    if (record === null && state.get().stage.kind !== 'none') return;
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) {
      if (record !== null) patch({ queue: { kind: 'unavailable' } });
      return;
    }
    if (record !== null) patch({ loading: true });
    // Every persona reads all its vault slots, the empty ones from pad vaults, and settles only
    // when the last one has answered. What this persona holds is not visible in what it sends.
    const own = deps.persona.get().vaults.filter((entry) => entry.config.chainId === deps.chain.id);
    // The open vault is shown the moment its own slot is read; the pads read after it do not
    // hold it back. A newer read that already showed wins over an older one that answers late.
    const show = (mine: SlotRead) => {
      if (record === null || mine.record !== record || read < shownRead) return;
      shownRead = read;
      const { fees, balance, queue } = mine;
      const fee =
        fees.kind === 'unavailable' ? null : feeCap(fees.value.baseFee, fees.value.priorityFee);
      patch({
        loading: false,
        queue: state.get().record === record ? keepReadable(state.get().queue, queue) : queue,
        guardianBalance:
          balance.kind === 'agree' || balance.kind === 'disagree' ? balance.value : null,
        guardianGasFloor: fee === null ? null : deps.vaultCore.guardianGasFloor(deps.chain.id, fee),
      });
    };
    // What is waiting shows before the past is proven, which can take many reads. The past
    // already on screen stays until the full read replaces it, so it does not flicker away.
    const showWaiting = (vault: VaultRecord, load: QueueLoad) => {
      if (record === null || vault !== record || read < shownRead) return;
      const shown = state.get().queue;
      patch({
        loading: false,
        queue:
          shown?.kind === 'ok' && load.kind === 'ok'
            ? { ...load, closed: shown.closed, historyComplete: shown.historyComplete }
            : keepReadable(shown, load),
      });
    };
    const reads = await readSlots(
      {
        pair,
        core: deps.vaultCore,
        vaultQueue: deps.vaultQueue,
        sleep,
        ...(deps.queueMemory === undefined ? {} : { memory: deps.queueMemory }),
      },
      pair,
      deps.chain.id,
      record === null ? own : [record, ...own.filter((entry) => entry !== record)],
      deps.random,
      show,
      showWaiting,
    );
    if (record === null || read < shownRead) return;
    if (!reads.some((entry) => entry.record === record)) patch({ loading: false });
  }

  /**
   * Watches a creation until the chain shows it. `resumed` is for a creation found after a
   * restart: running out of attempts then means "did not finish" rather than a failed send.
   */
  async function confirm(pending: PendingVault, attempts: number, resumed: boolean): Promise<void> {
    const { config, hash, guardianLabel: label } = pending;
    const giveUp = (notice: VaultNotice): void => {
      patch(resumed ? { stage: { kind: 'unfinished' } } : { stage: { kind: 'none' }, notice });
    };
    watching = true;
    try {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const result =
          hash === null ? await checkDeployed(deps, config) : await checkSetup(deps, config, hash);
        if (result.kind === 'reverted') {
          forgetPending(config.safe);
          patch({ stage: { kind: 'none' }, notice: { kind: 'reverted' } });
          deps.onSetupFailed?.();
          return;
        }
        if (result.kind === 'verified') {
          if (result.check.kind === 'protected') {
            deps.onSetupVerified?.(config, result.check.evidence);
            const watched = await deps.vaultWatch({
              chainId: config.chainId,
              safe: config.safe,
              delay: config.delay,
            });
            const record: VaultRecord = {
              config,
              guardianLabel: label,
              createdBlock: result.createdBlock,
              createdAtMs: deps.nowMs(),
              watchedAtMs: watched ? deps.nowMs() : null,
              queuedHere: [],
              tested: false,
            };
            // One write, so a restart can never see the vault saved and still pending.
            deps.persona.set((persona) =>
              saveVault(clearPendingVault(persona, config.safe), record),
            );
            patch({
              stage: { kind: 'ready' },
              record,
              notice: hash === null ? null : { kind: 'sent', what: 'setup', hash },
            });
            await refresh();
          } else if (result.check.kind === 'mismatch') {
            patch({ stage: { kind: 'mismatch', field: result.check.field } });
            deps.onSetupFailed?.();
          } else {
            giveUp({ kind: 'offline' });
          }
          return;
        }
        await sleep(receiptPollMs);
      }
      giveUp({ kind: 'failed' });
    } finally {
      watching = false;
    }
  }

  async function resume(): Promise<void> {
    if (watching || state.get().busy || state.get().record !== null) return;
    const pending = pendingOf(deps);
    if (pending === null) return;
    patch({ stage: { kind: 'confirming', hash: pending.hash }, notice: null });
    await confirm(pending, resumeAttempts, true);
  }

  async function setup(input: {
    guardian: Address;
    guardianLabel: string;
    cooldownHours: CooldownHours;
    salt?: Hex;
  }): Promise<void> {
    if (state.get().busy) return;
    if (deps.persona.get().vaults.length >= vaultReadSlots) {
      patch({ notice: { kind: 'full' } });
      return;
    }
    patch({ busy: true, stage: { kind: 'creating' }, notice: null });
    const result = await startSetup(
      {
        access: deps.access,
        vaultCore: deps.vaultCore,
        signer: deps.vaultSigner,
        randomSalt: deps.randomSalt,
      },
      {
        chain: deps.chain,
        owner: deps.account.address,
        signer: deps.account.signer,
        guardian: input.guardian,
        cooldownHours: input.cooldownHours,
        ...(input.salt === undefined ? {} : { salt: input.salt }),
      },
      {
        // From here the transaction may reach the chain whatever happens to the app.
        onSigned: (planned) => {
          deps.persona.set((persona) =>
            setPendingVault(persona, {
              config: planned,
              guardianLabel: input.guardianLabel,
              hash: null,
              startedAtMs: deps.nowMs(),
            }),
          );
        },
      },
    );
    if (result.kind !== 'sent') {
      // A signed transaction whose broadcast failed stays pending: some node may still hold it.
      patch({ busy: false, stage: { kind: 'none' }, notice: noticeOf(result) });
      return;
    }
    const sent: PendingVault = {
      config: result.config,
      guardianLabel: input.guardianLabel,
      hash: result.hash,
      startedAtMs: deps.nowMs(),
    };
    deps.persona.set((persona) => setPendingVault(persona, sent));
    patch({ busy: false, stage: { kind: 'confirming', hash: result.hash } });
    await confirm(sent, confirmAttempts, false);
  }

  async function run(
    operation: VaultOperation,
    what: 'queue' | 'execute' | 'clear-expired',
  ): Promise<void> {
    const record = state.get().record;
    if (record === null || state.get().busy) return;
    patch({ busy: true, notice: null });
    const result = await sendVaultOperation(deps, {
      chain: deps.chain,
      config: record.config,
      signer: deps.account.signer,
      operation,
    });
    if (result.kind === 'sent') {
      if (result.itemHash !== null) {
        const itemHash = result.itemHash;
        deps.persona.set((persona) =>
          updateVault(persona, record.config.safe, (entry) => ({
            ...entry,
            queuedHere: [...entry.queuedHere, itemHash],
          })),
        );
        patch({ record: recordOf(deps) });
      }
      patch({ busy: false, notice: { kind: 'sent', what, hash: result.hash } });
      // The queue only changes once the transaction is mined, so read it again then.
      const pair = deps.access.signingPair(deps.chain);
      if (pair !== null) {
        const look = await awaitReceipt(pair, result.hash, confirmAttempts, sleep);
        if (look.kind !== 'pending') {
          // The node that answers the next read can still be a block behind the receipt.
          const before = counters(state.get().queue);
          for (let attempt = 0; attempt < settleAttempts; attempt += 1) {
            if (attempt > 0) await sleep(receiptPollMs);
            await refresh();
            const after = counters(state.get().queue);
            if (before === null || (after !== null && after !== before)) break;
          }
        }
      }
      return;
    }
    patch({ busy: false, notice: noticeOf(result) });
  }

  return {
    state,
    setup,
    refresh,
    resume,
    queue: (item) => run({ kind: 'queue', item }, 'queue'),
    execute: (item) => run({ kind: 'execute', item }, 'execute'),
    clearExpired: () => run({ kind: 'clear-expired' }, 'clear-expired'),
    async topUp(amount) {
      const record = state.get().record;
      if (record === null || state.get().busy) return;
      patch({ busy: true, notice: null });
      const result = await sendTopUp(deps, {
        chain: deps.chain,
        from: record.config.owner,
        signer: deps.account.signer,
        guardian: record.config.guardian,
        amount,
      });
      patch({
        busy: false,
        notice:
          result.kind === 'sent'
            ? { kind: 'sent', what: 'top-up', hash: result.hash }
            : noticeOf(result),
      });
    },
    reserveFor(guardian, hours) {
      const plan = deps.vaultCore.plan({
        chainId: deps.chain.id,
        owner: deps.account.address,
        guardian,
        cooldownHours: hours,
        salt: deps.randomSalt(),
      });
      return plan.ok ? plan.gasReserve : null;
    },
    markTested() {
      const record = state.get().record;
      if (record === null) return;
      deps.persona.set((persona) =>
        updateVault(persona, record.config.safe, (entry) => ({ ...entry, tested: true })),
      );
      patch({ record: recordOf(deps) });
    },
    dismissNotice: () => {
      patch({ notice: null });
    },
    reset: () => {
      const pending = pendingOf(deps);
      if (pending !== null) forgetPending(pending.config.safe);
      patch({ stage: { kind: 'none' }, notice: null });
    },
  };
}
