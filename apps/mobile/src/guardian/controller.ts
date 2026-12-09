import { getAddress, type Address, type Hex } from 'viem';

import type { PairedState, PairedVault } from '../../modules/signer';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readBalance, readFees } from '../rpc/crossCheck';
import { maxFeePerGas as feeCap } from '../send/fees';
import type { TransactionSigner } from '../signing/signer';
import { saveVault, updateVault, type PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import type { WalletAccount } from '../wallet/services';
import { verifyVault } from '../vaults/chainRead';
import { findCreationBlock } from '../vaults/creationBlock';
import type { VaultCore } from '../vaults/core';
import { sendGuardianCancel } from '../vaults/operations';
import type { QueueLoad } from '../vaults/queue';
import type { DelayState, VaultField, VaultRecord } from '../vaults/types';
import { gasStatus, type GasStatus } from './gas';

export type GuardianStage =
  /** GRD-E01: no pairing, or paired but the vault plan has not been scanned. */
  | { kind: 'not-paired' }
  /** GRD-W1: the vault is not on the network yet, or the chain cannot be read. */
  | { kind: 'waiting' }
  /** The chain holds something other than the vault the two phones agreed on. */
  | { kind: 'mismatch'; field: VaultField }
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
  /** VLT-E07: the item ran before the stop reached the chain. */
  | { kind: 'executed-first' }
  /** VLT-E09: the stop was dropped or reverted. Nothing is resent. */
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
  persona: Store<PersonaData>;
  /** What the native side recognises. The app never writes it. */
  paired: () => PairedState;
  loadQueue: (record: VaultRecord) => Promise<QueueLoad>;
  readDelay: (record: VaultRecord) => Promise<DelayState | null>;
  vaultWatch: (vault: { chainId: number; safe: Address; delay: Address }) => Promise<boolean>;
  nowMs: () => number;
  /** The chain holds the vault as the plan said, so the signer keeps its pin for good. */
  onVerified?: (config: VaultRecord['config']) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface GuardianController {
  state: Store<GuardianState>;
  /** Reads the pairing and the vault and brings the screen up to date. */
  load: () => Promise<void>;
  stop: (target: StopTarget) => Promise<void>;
  dismissNotice: () => void;
}

const confirmPollMs = 3_000;
const confirmAttempts = 40;

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function pinnedVault(paired: PairedState, chainId: number): PairedVault | null {
  return paired.vaults.find((vault) => Number(vault.chainId) === chainId) ?? null;
}

function configOf(paired: PairedState, vault: PairedVault): VaultRecord['config'] | null {
  const { peer } = paired;
  if (peer === null) return null;
  return {
    chainId: Number(vault.chainId),
    safe: getAddress(vault.safe),
    delay: getAddress(vault.delay),
    canceller: getAddress(vault.canceller),
    owner: getAddress(peer.peer),
    guardian: getAddress(peer.own),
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
  // One search per unlock: a failed one costs about sixty reads, so it is not repeated on every load.
  let creationSearched = false;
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

  async function load(): Promise<void> {
    const paired = deps.paired();
    const { peer } = paired;
    const vault = pinnedVault(paired, deps.chain.id);
    if (peer === null) {
      patch({ stage: { kind: 'not-paired' }, peerLabel: null, pairedAtSecs: null, record: null });
      return;
    }
    patch({ peerLabel: peer.peerLabel, pairedAtSecs: Number(peer.createdAt) });
    const config = vault === null ? null : configOf(paired, vault);
    if (config === null) {
      patch({ stage: { kind: 'not-paired' }, record: null });
      return;
    }
    let record = storedRecord(config);
    if (record === null) {
      const created: VaultRecord = {
        config,
        guardianLabel: peer.peerLabel,
        // Zero until the vault is on the chain and its creation block is found; reading from the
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
    patch({ record, loading: true });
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
    if (check.kind !== 'protected') {
      patch({ stage: { kind: 'waiting' }, loading: false, offline: true });
      return;
    }
    deps.onVerified?.(config);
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
    if (record.createdBlock === 0n && !creationSearched) {
      creationSearched = true;
      const block = await findCreationBlock(pair, config.safe);
      if (block !== null && block > 0n) {
        deps.persona.set((persona) =>
          updateVault(persona, config.safe, (entry) => ({ ...entry, createdBlock: block })),
        );
        record = { ...record, createdBlock: block };
      }
    }
    const [queue, gas] = await Promise.all([deps.loadQueue(record), readGas(record)]);
    patch({
      stage: { kind: 'watching' },
      record,
      queue,
      gas,
      loading: false,
      offline: queue.kind === 'unavailable',
    });
  }

  async function confirmStop(
    hash: Hex,
    record: VaultRecord,
    newTxNonce: bigint,
    describe: GuardianNotice,
  ): Promise<void> {
    const pair = deps.access.signingPair(deps.chain);
    for (let attempt = 0; pair !== null && attempt < confirmAttempts; attempt += 1) {
      const receipts = await Promise.allSettled(pair.map((reader) => reader.receipt(hash)));
      const [first, second] = receipts;
      if (
        first?.status === 'fulfilled' &&
        second?.status === 'fulfilled' &&
        first.value !== null &&
        second.value !== null
      ) {
        const after = await deps.readDelay(record);
        const reached = after !== null && after.txNonce >= newTxNonce;
        if (first.value.status === 'reverted' || second.value.status === 'reverted') {
          patch({ notice: reached ? { kind: 'executed-first' } : { kind: 'reverted' } });
          return;
        }
        patch({ notice: reached ? describe : { kind: 'failed' } });
        return;
      }
      await sleep(confirmPollMs);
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
          await load();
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
    dismissNotice: () => {
      patch({ notice: null });
    },
  };
}
