import { getAddress, isAddressEqual, type Address, type Hex } from 'viem';

import type { PairedPeer, PairedState } from '../../modules/signer';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess, ReaderPair } from '../rpc/access';
import { sameSafeTx, type SafeTxFields, type VaultSigner } from '../signing/native';
import type { TransactionSigner } from '../signing/signer';
import type { PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import type { Vault } from '../vault/vault';
import type { WalletAccount } from '../wallet/services';
import { awaitReceipt, readHasCode, readSafeNonce, receiptPollMs, verifyVault } from './chainRead';
import type { VaultCore } from './core';
import { sendCall } from './operations';
import { readSafeLists, verifyRecoveryCandidate } from './recovery';
import { releaseFailureOf, releaseWindowMs, safeTxInput } from './release';
import { confirmGuardianReplacement } from './replacement';
import type { VaultConfig, VaultRecord } from './types';

export type ReplaceFailure =
  /** No vault, no new guardian paired, or an install that cannot do this. A decoy persona ends here too. */
  | 'unavailable'
  | 'offline'
  | 'locked'
  | 'cancelled'
  | 'blocked'
  /** The vault on the chain is not the one the two phones agreed on, or the chain's lists are not its own. */
  | 'mismatch'
  /** The vault's transaction number, owners or modules moved after the request was signed. */
  | 'stale'
  /** The old guardian did not answer in time. It looks the same whether it declined, was away or was lost. */
  | 'expired'
  | 'tampered'
  | 'unreadable'
  | 'would-fail'
  | 'short-of-fee'
  /** The transaction was mined and reverted, so nothing changed. */
  | 'reverted'
  /** The chain shows something other than the new guardian. Nothing was recorded. */
  | 'different'
  /** The signer would not apply the new pin, so nothing was recorded. */
  | 'refused'
  /** Sent, but not seen confirmed in time. The vault may still change; check it again. */
  | 'unconfirmed'
  | 'failed';

export type ReplaceStage =
  | { kind: 'idle' }
  | { kind: 'signing' }
  /** The request is on this screen for the old guardian to scan; its answer is awaited. */
  | {
      kind: 'waiting';
      parts: readonly string[];
      expiresAtMs: number;
      guardianLabel: string;
      newLabel: string;
    }
  | { kind: 'submitting' }
  | { kind: 'confirming'; hash: Hex }
  /** `handover` is what the new guardian scans to take the vault on, or null if the signer could not make it. */
  | { kind: 'done'; guardianLabel: string; handover: readonly string[] | null }
  | { kind: 'failed'; reason: ReplaceFailure; reasons?: readonly string[] };

export interface ReplaceState {
  stage: ReplaceStage;
  /** Something wrong with the last scan that leaves the request waiting: try scanning again. */
  notice: 'tampered' | 'unreadable' | null;
}

export interface ReplaceDeps {
  chain: SupportedChain;
  account: WalletAccount;
  access: ChainAccess;
  vaultCore: VaultCore;
  vaultSigner: Pick<VaultSigner, 'signReplaceGuardian'>;
  signer: TransactionSigner;
  persona: Store<PersonaData>;
  /** The signer's own checks of the pairings and the pins stand behind these. */
  pairing: Pick<
    Vault,
    'paired' | 'pairRelease' | 'pairReleaseAccept' | 'pairReplaced' | 'pairMove'
  >;
  nowMs: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ReplaceController {
  state: Store<ReplaceState>;
  /** Builds the replacement from fresh chain reads, signs it and shows the old guardian the request. */
  start: () => Promise<void>;
  /** Takes what was scanned from the old guardian and, if it is its signature for this request, sends. */
  accept: (parts: string[]) => Promise<void>;
  /** The request lapses on its own; this lets the screen notice. */
  expireIfDue: () => void;
  /** The user stops waiting. Nothing was sent. */
  cancel: () => void;
  /** Clears a finished attempt so another can start. */
  dismiss: () => void;
}

const confirmAttempts = 60;
// Looks at the vault after the receipt, for a node that has not caught up with the block yet.
const settleAttempts = 10;

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const sameList = (a: readonly Address[], b: readonly Address[]): boolean =>
  a.length === b.length &&
  a.every((entry, at) => b[at] !== undefined && isAddressEqual(entry, b[at]));

interface Pending {
  tx: SafeTxFields;
  ownerSignature: Hex;
  record: VaultRecord;
  successor: PairedPeer;
  owners: readonly Address[];
  modules: readonly Address[];
  after: VaultConfig;
  expiresAtMs: number;
}

/**
 * The guardian and the pairing the replacement needs, or null: a vault of this account on this
 * network, the guardian paired to take over, and the pairing in force being the one with the
 * guardian the vault records. Whatever this returns is only a proposal: the signer checks the same
 * against what it stored before it signs anything.
 */
function plan(
  paired: PairedState,
  record: VaultRecord | null,
): { record: VaultRecord; successor: PairedPeer } | null {
  const { peer, successor } = paired;
  if (record === null || peer === null || successor === null || successor === undefined)
    return null;
  if (!sameAddress(peer.peer, record.config.guardian)) return null;
  if (sameAddress(successor.peer, record.config.guardian)) return null;
  return { record, successor };
}

/**
 * Replaces the guardian with both phones. The main phone builds the Safe transaction from fresh
 * owners and modules reads, signs it, and shows the old guardian the request. It sends only what
 * the old guardian's own signature for exactly that request completes, waits for the chain, and
 * records the new guardian only when two sources and the core agree the vault now has it. Every
 * check of who signed what is the signer's; this orders the steps and fails closed in plain terms.
 */
export function createReplaceController(deps: ReplaceDeps): ReplaceController {
  const state = createStore<ReplaceState>({ stage: { kind: 'idle' }, notice: null });
  let pending: Pending | null = null;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));

  const set = (stage: ReplaceStage, notice: ReplaceState['notice'] = null): void => {
    state.set({ stage, notice });
  };
  const fail = (reason: ReplaceFailure, reasons?: readonly string[]): void => {
    pending = null;
    set(reasons === undefined ? { kind: 'failed', reason } : { kind: 'failed', reason, reasons });
  };

  function ownRecord(): VaultRecord | null {
    return (
      deps.persona
        .get()
        .vaults.find(
          (entry) =>
            entry.config.chainId === deps.chain.id &&
            sameAddress(entry.config.owner, deps.account.address),
        ) ?? null
    );
  }

  function keepPin(chainId: string, safe: string, snapshot: string[]) {
    return deps.pairing.pairReplaced(chainId, safe, snapshot);
  }

  async function settle(
    pair: ReaderPair,
    successor: PairedPeer,
    after: VaultConfig,
  ): Promise<ReplaceFailure | 'updated'> {
    const outcome = await confirmGuardianReplacement({
      pair,
      vaultCore: deps.vaultCore,
      after,
      guardianLabel: successor.peerLabel,
      keepPin,
      persona: deps.persona,
    });
    return outcome === 'updated' ? 'updated' : outcome === 'refused' ? 'refused' : 'different';
  }

  async function finish(successor: PairedPeer, record: VaultRecord): Promise<void> {
    const moved = await deps.pairing.pairMove(String(deps.chain.id), record.config.safe);
    set({
      kind: 'done',
      guardianLabel: successor.peerLabel,
      handover: moved.status === 'ok' ? moved.parts : null,
    });
  }

  /** Waits for the chain to show the replacement, then lets the confirmation and the signer record it. */
  async function confirm(
    pair: ReaderPair,
    hash: Hex,
    waiting: Pick<Pending, 'record' | 'successor' | 'after'>,
  ): Promise<void> {
    set({ kind: 'confirming', hash });
    const look = await awaitReceipt(pair, hash, confirmAttempts, sleep);
    if (look.kind === 'reverted') {
      fail('reverted');
      return;
    }
    let result: ReplaceFailure | 'updated' = 'unconfirmed';
    if (look.kind === 'success') {
      for (let attempt = 0; attempt < settleAttempts; attempt += 1) {
        result = await settle(pair, waiting.successor, waiting.after);
        // A node that lags behind its peer answers with the old vault for a moment.
        if (result !== 'different') break;
        await sleep(receiptPollMs);
      }
    }
    if (result === 'updated') {
      await finish(waiting.successor, waiting.record);
      return;
    }
    fail(result);
  }

  /**
   * A replacement that ran while the app was away: the vault no longer reads as the record says. The
   * chain is asked what the vault is now, and it counts only if that is the guardian that paired.
   */
  async function resume(
    pair: ReaderPair,
    record: VaultRecord,
    successor: PairedPeer,
  ): Promise<void> {
    const found = await verifyRecoveryCandidate(
      {
        access: deps.access,
        vaultCore: deps.vaultCore,
        chainFor: (id) => (id === deps.chain.id ? deps.chain : null),
      },
      { chainId: record.config.chainId, safe: record.config.safe },
      record.config.owner,
    );
    if (found.kind === 'unreadable') {
      fail('offline');
      return;
    }
    if (found.kind !== 'verified' || !sameAddress(found.guardian, successor.peer)) {
      fail('mismatch');
      return;
    }
    const result = await settle(pair, successor, {
      ...record.config,
      guardian: getAddress(found.guardian),
      canceller: getAddress(found.canceller),
    });
    if (result !== 'updated') {
      fail(result);
      return;
    }
    await finish(successor, record);
  }

  async function start(): Promise<void> {
    const { stage } = state.get();
    if (stage.kind === 'signing' || stage.kind === 'waiting' || stage.kind === 'submitting') return;
    set({ kind: 'signing' });
    const ready = plan(deps.pairing.paired(), ownRecord());
    if (ready === null) {
      fail('unavailable');
      return;
    }
    const { record, successor } = ready;
    const { config } = record;
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) {
      fail('offline');
      return;
    }
    const check = await verifyVault(pair, deps.vaultCore, config);
    if (check.kind === 'mismatch') {
      await resume(pair, record, successor);
      return;
    }
    if (check.kind !== 'protected') {
      fail('offline');
      return;
    }
    const lists = await readSafeLists(pair, config.safe);
    const nonce = await readSafeNonce(pair, config.safe);
    if (lists === null || nonce === null) {
      fail('offline');
      return;
    }
    const newGuardian = getAddress(successor.peer);
    // The signer builds the replacement and signs that same transaction, so this phone uses what comes
    // back; building it here too would draw another salt and the signature would not fit.
    const signed = await deps.vaultSigner.signReplaceGuardian({
      signer: deps.account.signer,
      config,
      owners: lists.owners,
      modules: lists.modules,
      newGuardian,
      safeNonce: nonce,
    });
    switch (signed.kind) {
      case 'cancelled':
      case 'locked': {
        fail(signed.kind);
        return;
      }
      case 'unavailable': {
        fail('unavailable');
        return;
      }
      case 'blocked': {
        fail('blocked', signed.reasons);
        return;
      }
      case 'signed':
        break;
    }
    // The signer built this transaction, so the core checks it against the same fresh reads before it goes
    // anywhere: it must be the one batch the core builds for this vault and guardian, and its vault the result.
    const rebuilt = deps.vaultCore.replaceGuardianMatching(
      config,
      lists.owners,
      lists.modules,
      newGuardian,
      nonce,
      signed.tx,
    );
    if (
      rebuilt === null ||
      !sameSafeTx(rebuilt.tx, signed.tx) ||
      !isAddressEqual(rebuilt.after.canceller, signed.after.canceller) ||
      !isAddressEqual(rebuilt.after.guardian, signed.after.guardian)
    ) {
      fail('mismatch');
      return;
    }
    // Another attempt may already have deployed it, or someone put code there first; the batch would revert.
    const deployed = await readHasCode(pair, signed.after.canceller);
    if (deployed === null) {
      fail('offline');
      return;
    }
    if (deployed) {
      fail('stale');
      return;
    }
    const request = await deps.pairing.pairRelease(
      String(deps.chain.id),
      safeTxInput(signed.tx),
      signed.signature,
    );
    if (request.status === 'failed') {
      fail(releaseFailureOf(request.reason));
      return;
    }
    const expiresAtMs = deps.nowMs() + releaseWindowMs;
    pending = {
      tx: signed.tx,
      ownerSignature: signed.signature,
      record,
      successor,
      owners: lists.owners,
      modules: lists.modules,
      after: signed.after,
      expiresAtMs,
    };
    set({
      kind: 'waiting',
      parts: request.parts,
      expiresAtMs,
      guardianLabel: record.guardianLabel,
      newLabel: successor.peerLabel,
    });
  }

  async function accept(parts: string[]): Promise<void> {
    const waiting = pending;
    if (waiting === null || state.get().stage.kind !== 'waiting') return;
    if (deps.nowMs() >= waiting.expiresAtMs) {
      fail('expired');
      return;
    }
    const answer = await deps.pairing.pairReleaseAccept(
      String(deps.chain.id),
      safeTxInput(waiting.tx),
      parts,
    );
    if (answer.status === 'failed') {
      const reason = releaseFailureOf(answer.reason);
      // A bad scan changes nothing: the request stays open for the real answer.
      if (reason === 'tampered' || reason === 'unreadable') {
        set(state.get().stage, reason);
        return;
      }
      fail(reason);
      return;
    }
    set({ kind: 'submitting' });
    const { config } = waiting.record;
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) {
      fail('offline');
      return;
    }
    // The chain decides whether this is still the next transaction and the same owners and modules.
    const nonce = await readSafeNonce(pair, config.safe);
    const lists = await readSafeLists(pair, config.safe);
    if (nonce === null || lists === null) {
      fail('offline');
      return;
    }
    if (
      nonce !== waiting.tx.nonce ||
      !sameList(lists.owners, waiting.owners) ||
      !sameList(lists.modules, waiting.modules)
    ) {
      fail('stale');
      return;
    }
    const call = deps.vaultCore.execCall(
      waiting.tx,
      [config.owner, config.guardian],
      [
        { signer: config.owner, signature: waiting.ownerSignature },
        { signer: config.guardian, signature: `0x${answer.signature}` },
      ],
    );
    if (call === null) {
      fail('tampered');
      return;
    }
    pending = null;
    const result = await sendCall(deps, {
      chain: deps.chain,
      from: config.owner,
      signer: deps.account.signer,
      call,
    });
    switch (result.kind) {
      case 'sent':
        await confirm(pair, result.hash, waiting);
        return;
      case 'cancelled':
      case 'locked':
      case 'unavailable': {
        fail(result.kind);
        return;
      }
      case 'blocked': {
        fail('blocked', result.reasons);
        return;
      }
      case 'unreachable': {
        fail('offline');
        return;
      }
      case 'would-fail': {
        fail('would-fail');
        return;
      }
      case 'short-of-fee': {
        fail('short-of-fee');
        return;
      }
      case 'broadcast-failed': {
        fail('failed');
        return;
      }
    }
  }

  return {
    state,
    start,
    accept,
    expireIfDue: () => {
      if (pending !== null && deps.nowMs() >= pending.expiresAtMs) fail('expired');
    },
    cancel: () => {
      pending = null;
      set({ kind: 'idle' });
    },
    dismiss: () => {
      const { kind } = state.get().stage;
      if (kind === 'failed' || kind === 'done') set({ kind: 'idle' });
    },
  };
}
