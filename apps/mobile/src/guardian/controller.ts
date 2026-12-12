import { getAddress, type Address, type Hex } from 'viem';

import type {
  PairedState,
  PairedVault,
  PairForgetResult,
  PairStepResult,
} from '../../modules/signer';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readBalance, readFees } from '../rpc/crossCheck';
import { maxFeePerGas as feeCap } from '../send/fees';
import type { TransactionSigner } from '../signing/signer';
import { saveVault, updateVault, type PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import type { WalletAccount } from '../wallet/services';
import { awaitReceipt, receiptPollMs, verifyVault } from '../vaults/chainRead';
import { verifyRecoveryCandidate } from '../vaults/recovery';
import type { VaultCore } from '../vaults/core';
import { sendGuardianCancel, type OperationDeps } from '../vaults/operations';
import { padVaults } from '../vaults/padding';
import { keepReadable, type QueueLoad } from '../vaults/queue';
import { readEachSlot, recordFor } from '../vaults/slots';
import type { DelayState, VaultField, VaultRecord } from '../vaults/types';
import { gasStatus, type GasStatus } from './gas';

export type GuardianStage =
  /** No pairing, or paired but the vault plan has not been scanned. */
  | { kind: 'not-paired' }
  /** The vault is not on the network yet, or the chain cannot be read. */
  | { kind: 'waiting' }
  /** The chain holds something other than the vault the two phones agreed on. */
  | { kind: 'mismatch'; field: VaultField }
  /** The chain shows another guardian, and this phone's signer let the vault go. */
  | { kind: 'replaced' }
  | { kind: 'watching' };

export type StopTarget = { kind: 'item'; nonce: bigint } | { kind: 'all' };

export type GuardianNotice =
  | { kind: 'stopped'; earlier: number; to: Address; value: bigint }
  | { kind: 'stopped-all'; count: number }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'offline' }
  | { kind: 'no-gas' }
  /** The item ran before the stop reached the chain. */
  | { kind: 'executed-first' }
  /** The stop was dropped or reverted. Nothing is resent. */
  | { kind: 'reverted' }
  | { kind: 'failed' };

export interface GuardianState {
  stage: GuardianStage;
  /** The main phone's name, from the pairing. */
  peerLabel: string | null;
  /** Unix seconds the pairing was agreed. */
  pairedAtSecs: number | null;
  record: VaultRecord | null;
  queue: QueueLoad | null;
  loading: boolean;
  busy: boolean;
  /** True when the last read could not reach the chain. */
  offline: boolean;
  gas: GasStatus;
  notice: GuardianNotice | null;
}

export interface GuardianDeps {
  chain: SupportedChain;
  /** This phone's only account. */
  account: WalletAccount;
  access: ChainAccess;
  vaultCore: VaultCore;
  signer: TransactionSigner;
  /** Asks the backend to simulate a call. Without a verdict the core holds the sheet. */
  verdict?: NonNullable<OperationDeps['verdict']>;
  risk?: NonNullable<OperationDeps['risk']>;
  riskSubjects?: NonNullable<OperationDeps['riskSubjects']>;
  persona: Store<PersonaData>;
  /** What the native side recognises. The app never writes it. */
  paired: () => PairedState;
  loadQueue: (record: VaultRecord, onWaiting?: (load: QueueLoad) => void) => Promise<QueueLoad>;
  readDelay: (record: VaultRecord) => Promise<DelayState | null>;
  vaultWatch: (vault: { chainId: number; safe: Address; delay: Address }) => Promise<boolean>;
  nowMs: () => number;
  /** The chain holds the vault as the plan said, so the signer keeps its pin for good. `evidence` is what the core accepted. */
  onVerified?: (config: VaultRecord['config'], evidence: readonly Hex[]) => void;
  /**
   * The chain shows the vault with the guardian a replacement this phone approved was to install, which `snapshot`
   * proves to the signer's own core; the signer then keeps the vault under that guardian and stops signing for it.
   */
  replaced: (chainId: string, safe: string, snapshot: string[]) => Promise<PairStepResult>;
  /**
   * The signer drops its pin for a vault after its own dialog and, while this phone still guards the vault, the
   * PIN. The chain is not touched: the vault still needs this phone's key.
   */
  forgetVault: (chainId: string, safe: string) => Promise<PairForgetResult>;
  sleep?: (ms: number) => Promise<void>;
}

export interface GuardianController {
  state: Store<GuardianState>;
  /** Reads the pairing and the vault and brings the screen up to date. */
  load: () => Promise<void>;
  stop: (target: StopTarget) => Promise<void>;
  /** The signer drops its pin after the user confirms, then the record goes. The chain is unchanged. */
  forget: () => Promise<void>;
  dismissNotice: () => void;
}

const confirmAttempts = 40;
// Reads of the list after a mined stop, until the Delay's head shows it.
const settleAttempts = 5;

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * A vault this phone still guards. After a replacement the signer keeps the pin with the new guardian, so
 * it can refuse to sign for it; such a pin is not this phone's vault any more.
 */
function pinnedVault(paired: PairedState, chainId: number): PairedVault | null {
  const { peer } = paired;
  if (peer === null) return null;
  return (
    paired.vaults.find(
      (vault) => Number(vault.chainId) === chainId && sameAddress(vault.guardian, peer.own),
    ) ?? null
  );
}

function configOf(paired: PairedState, vault: PairedVault): VaultRecord['config'] | null {
  const { peer } = paired;
  if (peer === null) return null;
  return {
    chainId: Number(vault.chainId),
    safe: getAddress(vault.safe),
    delay: getAddress(vault.delay),
    canceller: getAddress(vault.canceller),
    owner: getAddress(vault.owner),
    guardian: getAddress(vault.guardian),
    cooldownSecs: peer.cooldownSecs,
    expirationSecs: peer.expirationSecs,
  };
}

/** The vault this phone guards on `chainId`, as its stored pairing and pin describe it. */
export function guardedVault(paired: PairedState, chainId: number): VaultRecord['config'] | null {
  const vault = pinnedVault(paired, chainId);
  return vault === null ? null : configOf(paired, vault);
}

/**
 * Everything the guardian's one screen does. The vault is shown as watched only after the core
 * accepted what two chain sources returned for it, and a stop is built by the core from a fresh
 * read of the Delay, then signed through the native sheet, which refuses anything but a cancel
 * to the paired canceller.
 */
export function createGuardianController(deps: GuardianDeps): GuardianController {
  const state = createStore<GuardianState>({
    stage: { kind: 'not-paired' },
    peerLabel: null,
    pairedAtSecs: null,
    record: null,
    queue: null,
    loading: false,
    busy: false,
    offline: false,
    gas: { kind: 'unknown' },
    notice: null,
  });
  const sleep =
    deps.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));
  const patch = (change: Partial<GuardianState>): void => {
    state.set((previous) => ({ ...previous, ...change }));
  };

  function storedRecord(config: VaultRecord['config']): VaultRecord | null {
    return (
      deps.persona
        .get()
        .vaults.find(
          (entry) =>
            entry.config.chainId === config.chainId && sameAddress(entry.config.safe, config.safe),
        ) ?? null
    );
  }

  async function readGas(record: VaultRecord): Promise<GasStatus> {
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) return { kind: 'unknown' };
    const [balance, fees] = await Promise.all([
      readBalance(pair, record.config.guardian),
      readFees(pair),
    ]);
    const wei = balance.kind === 'unavailable' ? null : balance.value;
    const fee =
      fees.kind === 'unavailable' ? null : feeCap(fees.value.baseFee, fees.value.priorityFee);
    const floor = fee === null ? null : deps.vaultCore.guardianGasFloor(deps.chain.id, fee);
    return gasStatus(wei, floor);
  }

  async function readOne(
    record: VaultRecord,
    onWaiting?: (load: QueueLoad) => void,
  ): Promise<{ queue: QueueLoad; gas: GasStatus }> {
    const [queue, gas] = await Promise.all([deps.loadQueue(record, onWaiting), readGas(record)]);
    return { queue, gas };
  }

  /**
   * With no vault to guard the screen still checks and reads what it does for one, against the pad
   * vaults, so an install that guards nothing sends what one that guards a vault sends.
   */
  async function readPadsOnly(): Promise<void> {
    const pair = deps.access.signingPair(deps.chain);
    const [stand] = padVaults(deps.chain.id);
    if (pair !== null && stand !== undefined) {
      await verifyVault(pair, deps.vaultCore, recordFor(stand).config);
    }
    await readEachSlot(deps.chain.id, [], readOne);
  }

  /** The vault as the chain shows it once another guardian holds it, or null when it is anything else. */
  async function replacementOf(
    config: VaultRecord['config'],
  ): Promise<{ guardian: Address; canceller: Address; evidence: readonly Hex[] } | null> {
    const found = await verifyRecoveryCandidate(
      {
        access: deps.access,
        vaultCore: deps.vaultCore,
        chainFor: (id) => (id === deps.chain.id ? deps.chain : null),
      },
      { chainId: config.chainId, safe: config.safe },
      config.owner,
    );
    if (found.kind !== 'verified' || sameAddress(found.guardian, deps.account.address)) return null;
    return { guardian: found.guardian, canceller: found.canceller, evidence: found.evidence };
  }

  // Reads can take long on public nodes and overlap; one must never replace what a read that
  // started after it has already shown.
  let startedReads = 0;
  let shownRead = 0;
  // The Delay's txNonce once a stop from this phone is mined, read from both nodes. A list read
  // from a node still behind it would show a stopped withdrawal as waiting again.
  let mined: { delay: Address; txNonce: bigint } | null = null;

  async function load(): Promise<void> {
    startedReads += 1;
    const current = startedReads;
    const paired = deps.paired();
    const { peer } = paired;
    const vault = pinnedVault(paired, deps.chain.id);
    if (peer === null) {
      await readPadsOnly();
      patch({ stage: { kind: 'not-paired' }, peerLabel: null, pairedAtSecs: null, record: null });
      return;
    }
    patch({ peerLabel: peer.peerLabel, pairedAtSecs: Number(peer.createdAt) });
    const config = vault === null ? null : configOf(paired, vault);
    if (config === null) {
      // The signer lets a vault go when this phone was replaced; the record stays until the user clears it,
      // so the replaced state is still there after a restart, but only while the chain keeps saying so.
      const left = deps.persona
        .get()
        .vaults.find(
          (entry) =>
            entry.config.chainId === deps.chain.id &&
            sameAddress(entry.config.guardian, deps.account.address) &&
            sameAddress(entry.config.owner, peer.peer),
        );
      if (left !== undefined && (await replacementOf(left.config)) !== null) {
        patch({ stage: { kind: 'replaced' }, record: null, loading: false, queue: null });
        return;
      }
      await readPadsOnly();
      patch({ stage: { kind: 'not-paired' }, record: null });
      return;
    }
    let record = storedRecord(config);
    if (record === null) {
      const created: VaultRecord = {
        config,
        guardianLabel: peer.peerLabel,
        // Zero until the vault is on the chain and its creation block is found by the slot plan; reading from the
        // start finds every item in the meantime.
        createdBlock: 0n,
        createdAtMs: deps.nowMs(),
        watchedAtMs: null,
        queuedHere: [],
        tested: false,
      };
      record = created;
      deps.persona.set((persona) => saveVault(persona, created));
    }
    // A pinned vault means the pairing is done, so "not paired" must not linger while the chain
    // is read, which can take a while on a slow network.
    patch({
      record,
      loading: true,
      ...(state.get().stage.kind === 'not-paired' ? { stage: { kind: 'waiting' } as const } : {}),
    });
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) {
      patch({ stage: { kind: 'waiting' }, loading: false, offline: true });
      return;
    }
    const check = await verifyVault(pair, deps.vaultCore, config);
    if (check.kind === 'unavailable') {
      patch({ stage: { kind: 'waiting' }, loading: false, offline: true });
      return;
    }
    if (check.kind === 'mismatch' && check.field !== 'notDeployed') {
      // A replacement this phone approved looks like a mismatch until the signer is told the chain shows it.
      const next = await replacementOf(config);
      if (next !== null) {
        const gone = await deps.replaced(String(config.chainId), config.safe, [...next.evidence]);
        if (gone.status === 'ok') {
          patch({ stage: { kind: 'replaced' }, loading: false, offline: false, queue: null });
          return;
        }
      }
    }
    if (check.kind === 'mismatch') {
      // Not created yet looks like a mismatch of the first thing the core reads; that is waiting, not danger.
      patch({
        stage:
          check.field === 'notDeployed'
            ? { kind: 'waiting' }
            : { kind: 'mismatch', field: check.field },
        loading: false,
        offline: false,
        queue: null,
      });
      return;
    }
    deps.onVerified?.(config, check.evidence);
    if (record.watchedAtMs === null) {
      const watched = await deps.vaultWatch({
        chainId: config.chainId,
        safe: config.safe,
        delay: config.delay,
      });
      if (watched) {
        const at = deps.nowMs();
        deps.persona.set((persona) =>
          updateVault(persona, config.safe, (entry) => ({ ...entry, watchedAtMs: at })),
        );
        record = { ...record, watchedAtMs: at };
      }
    }
    const behind = (queue: QueueLoad): boolean =>
      mined !== null &&
      sameAddress(mined.delay, record.config.delay) &&
      queue.kind !== 'unavailable' &&
      queue.state.txNonce < mined.txNonce;
    // What is waiting is what a guardian acts on, so it shows before the past is proven.
    const showWaiting = (load: QueueLoad): void => {
      if (current < shownRead || startedReads !== current || behind(load)) return;
      patch({
        stage: { kind: 'watching' },
        record,
        queue: keepReadable(state.get().queue, load),
        loading: false,
        offline: false,
      });
    };
    const real = record;
    const [read] = await readEachSlot(deps.chain.id, [record], (slot) =>
      readOne(slot, slot === real ? showWaiting : undefined),
    );
    if (current < shownRead) return;
    const fresh: QueueLoad = read?.queue ?? { kind: 'unavailable' };
    const queue = keepReadable(state.get().queue, fresh);
    if (behind(queue)) return;
    shownRead = current;
    const gas: GasStatus = read?.gas ?? { kind: 'unknown' };
    patch({
      stage: { kind: 'watching' },
      record,
      queue,
      gas,
      loading: false,
      offline: fresh.kind === 'unavailable',
    });
  }

  /** Takes the items the chain now counts as done off the list until the next read shows it. */
  function showMined(delay: Address, after: DelayState): void {
    if (mined === null || !sameAddress(mined.delay, delay) || after.txNonce > mined.txNonce) {
      mined = { delay, txNonce: after.txNonce };
    }
    const queue = state.get().queue;
    if (queue === null || queue.kind === 'unavailable' || queue.state.txNonce >= after.txNonce)
      return;
    const counted = { ...queue.state, txNonce: after.txNonce, queueNonce: after.queueNonce };
    patch({
      queue:
        queue.kind === 'ok'
          ? {
              ...queue,
              state: counted,
              items: queue.items.filter((entry) => entry.nonce >= after.txNonce),
            }
          : { ...queue, state: counted },
    });
  }

  async function confirmStop(
    hash: Hex,
    record: VaultRecord,
    newTxNonce: bigint,
    describe: GuardianNotice,
  ): Promise<void> {
    const pair = deps.access.signingPair(deps.chain);
    const look =
      pair === null
        ? ({ kind: 'pending' } as const)
        : await awaitReceipt(pair, hash, confirmAttempts, sleep);
    if (look.kind !== 'pending') {
      const after = await deps.readDelay(record);
      const reached = after !== null && after.txNonce >= newTxNonce;
      if (reached) showMined(record.config.delay, after);
      if (look.kind === 'reverted') {
        patch({ notice: reached ? { kind: 'executed-first' } : { kind: 'reverted' } });
        return;
      }
      patch({ notice: reached ? describe : { kind: 'failed' } });
      return;
    }
    patch({ notice: { kind: 'failed' } });
  }

  async function stop(target: StopTarget): Promise<void> {
    const { record, busy } = state.get();
    if (record === null || busy) return;
    patch({ busy: true, notice: null });
    try {
      // A fresh read, never the one on screen: the chain may have moved since it was drawn.
      const now = await deps.readDelay(record);
      if (now === null) {
        patch({ notice: { kind: 'offline' } });
        return;
      }
      const queue = state.get().queue;
      const items = queue?.kind === 'ok' ? queue.items : [];
      let newTxNonce = now.queueNonce;
      let describe: GuardianNotice = {
        kind: 'stopped-all',
        count: Number(now.queueNonce - now.txNonce),
      };
      if (target.kind === 'item') {
        if (target.nonce < now.txNonce) {
          patch({ notice: { kind: 'executed-first' } });
          return;
        }
        const chosen = items.find((entry) => entry.nonce === target.nonce);
        if (chosen === undefined) {
          patch({ notice: { kind: 'failed' } });
          return;
        }
        newTxNonce = target.nonce + 1n;
        describe = {
          kind: 'stopped',
          earlier: Number(target.nonce - now.txNonce),
          to: chosen.fields.to,
          value: chosen.fields.value,
        };
      }
      const call = deps.vaultCore.cancelCall(record.config, now, newTxNonce);
      if (call === null) {
        patch({ notice: { kind: 'failed' } });
        return;
      }
      const result = await sendGuardianCancel(deps, {
        chain: deps.chain,
        from: record.config.guardian,
        signer: deps.account.signer,
        call,
      });
      switch (result.kind) {
        case 'sent':
          await confirmStop(result.hash, record, newTxNonce, describe);
          // The node that answers the next read can still be a block behind the receipt.
          for (let attempt = 0; attempt < settleAttempts; attempt += 1) {
            if (attempt > 0) await sleep(receiptPollMs);
            await load();
            const queue = state.get().queue;
            if (
              queue !== null &&
              queue.kind !== 'unavailable' &&
              queue.state.txNonce >= newTxNonce
            ) {
              break;
            }
          }
          return;
        case 'cancelled':
        case 'locked':
          patch({ notice: { kind: result.kind } });
          return;
        case 'blocked':
          patch({ notice: { kind: 'blocked', reasons: result.reasons } });
          return;
        case 'short-of-fee':
          patch({ notice: { kind: 'no-gas' } });
          return;
        case 'unreachable':
          patch({ notice: { kind: 'offline' } });
          return;
        case 'would-fail':
        case 'unavailable':
        case 'broadcast-failed':
          patch({ notice: { kind: 'failed' } });
          return;
      }
    } finally {
      patch({ busy: false });
    }
  }

  return {
    state,
    load,
    stop,
    forget: async () => {
      const pin = deps.paired().vaults.find((entry) => Number(entry.chainId) === deps.chain.id);
      if (pin !== undefined) {
        const result = await deps.forgetVault(String(deps.chain.id), pin.safe);
        if (result.status === 'declined') return;
        if (result.status === 'failed') {
          patch({ notice: { kind: 'failed' } });
          return;
        }
      }
      const own = deps.account.address;
      deps.persona.set((persona) => ({
        ...persona,
        vaults: persona.vaults.filter(
          (entry) =>
            !(entry.config.chainId === deps.chain.id && sameAddress(entry.config.guardian, own)),
        ),
      }));
      patch({ stage: { kind: 'not-paired' }, record: null });
    },
    dismissNotice: () => {
      patch({ notice: null });
    },
  };
}
