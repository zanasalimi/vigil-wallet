import { type Address, type Hex } from 'viem';

import type { PairFailureReason, SafeTxInput } from '../../modules/signer';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { SafeTxFields, VaultSigner } from '../signing/native';
import type { TransactionSigner } from '../signing/signer';
import type { PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import type { Vault } from '../vault/vault';
import type { WalletAccount } from '../wallet/services';
import { readSafeNonce, verifyVault } from './chainRead';
import type { VaultCore } from './core';
import { sendCall } from './operations';
import type { VaultRecord } from './types';

/** How long the guardian has to answer. The signer stamps the request with the same window. */
export const releaseWindowMs = 240_000;

export type ReleaseFailure =
  /** No vault on this phone to release from, or this install cannot take the part. A decoy persona ends here too. */
  | 'unavailable'
  | 'offline'
  | 'locked'
  | 'cancelled'
  | 'blocked'
  /** The vault on the chain is not the one the two phones agreed on. */
  | 'mismatch'
  /** The vault's transaction number moved after the request was signed. */
  | 'stale'
  | 'expired'
  /** An answer that is not for this request or not from the guardian. */
  | 'tampered'
  /** A scan that is not a whole frame. */
  | 'unreadable'
  /** The network would refuse the final transaction. */
  | 'would-fail'
  | 'short-of-fee'
  | 'failed';

export type ReleaseStage =
  | { kind: 'idle' }
  | { kind: 'signing' }
  /** The request is on this screen for the guardian to scan; its answer is awaited. */
  | { kind: 'waiting'; parts: readonly string[]; expiresAtMs: number }
  | { kind: 'submitting' }
  | { kind: 'sent'; hash: Hex }
  | { kind: 'failed'; reason: ReleaseFailure; reasons?: readonly string[] };

export interface ReleaseState {
  stage: ReleaseStage;
  /** Something wrong with the last scan that leaves the request waiting: try scanning again. */
  notice: 'tampered' | 'unreadable' | null;
}

export interface ReleaseInput {
  to: Address;
  value: bigint;
  data: Hex;
}

export interface ReleaseDeps {
  chain: SupportedChain;
  account: WalletAccount;
  access: ChainAccess;
  vaultCore: VaultCore;
  vaultSigner: Pick<VaultSigner, 'signSafeTx'>;
  signer: TransactionSigner;
  persona: Store<PersonaData>;
  /** The signer's own checks of the pairing and the vault pins stand behind these. */
  pairing: Pick<Vault, 'pairRelease' | 'pairReleaseAccept'>;
  nowMs: () => number;
}

export interface ReleaseController {
  state: Store<ReleaseState>;
  /** Signs a transaction for the vault and builds the request for the guardian. */
  start: (input: ReleaseInput) => Promise<void>;
  /** Takes what was scanned from the guardian and, if it is its signature for this request, sends. */
  accept: (parts: string[]) => Promise<void>;
  /** The request lapses on its own; this lets the screen notice. */
  expireIfDue: () => void;
  /** The user stops waiting. Nothing was sent. */
  cancel: () => void;
  /** Clears a finished attempt so another can start. */
  dismiss: () => void;
}

const failures: Readonly<Partial<Record<PairFailureReason, ReleaseFailure>>> = {
  locked: 'locked',
  not_available: 'unavailable',
  plan_mismatch: 'unavailable',
  expired: 'expired',
  bad_params: 'mismatch',
  bad_signature: 'tampered',
  commit_mismatch: 'tampered',
  bad_frame: 'unreadable',
  bad_part: 'unreadable',
  too_large: 'unreadable',
  incomplete: 'unreadable',
  inconsistent: 'unreadable',
  unknown_version: 'unreadable',
  unknown_kind: 'unreadable',
  malformed: 'unreadable',
  trailing_data: 'unreadable',
};

/** The reason a signer failure ends or interrupts a release. */
export function releaseFailureOf(reason: PairFailureReason): ReleaseFailure {
  return failures[reason] ?? 'failed';
}

/** What the signer takes: decimal strings and lowercase hex without a prefix. */
export function safeTxInput(tx: SafeTxFields): SafeTxInput {
  return {
    safe: tx.safe,
    to: tx.to,
    value: tx.value.toString(),
    data: tx.data.slice(2).toLowerCase(),
    operation: tx.operation,
    nonce: tx.nonce.toString(),
  };
}

interface Pending {
  tx: SafeTxFields;
  ownerSignature: Hex;
  record: VaultRecord;
  expiresAtMs: number;
}

/**
 * Releases funds from the vault with both phones. The main phone signs a Safe transaction at
 * the nonce the chain holds, shows the guardian the request, and sends only what the guardian's
 * own signature for exactly that request completes. Every check that decides who signed what is
 * the signer's; this reads the chain, orders the steps and fails closed in plain terms.
 */
export function createReleaseController(deps: ReleaseDeps): ReleaseController {
  const state = createStore<ReleaseState>({ stage: { kind: 'idle' }, notice: null });
  let pending: Pending | null = null;

  const set = (stage: ReleaseStage, notice: ReleaseState['notice'] = null): void => {
    state.set({ stage, notice });
  };
  const fail = (reason: ReleaseFailure, reasons?: readonly string[]): void => {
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
            entry.config.owner.toLowerCase() === deps.account.address.toLowerCase(),
        ) ?? null
    );
  }

  async function start(input: ReleaseInput): Promise<void> {
    const { stage } = state.get();
    if (stage.kind === 'signing' || stage.kind === 'waiting' || stage.kind === 'submitting') return;
    set({ kind: 'signing' });
    const record = ownRecord();
    if (record === null) {
      fail('unavailable');
      return;
    }
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) {
      fail('offline');
      return;
    }
    const check = await verifyVault(pair, deps.vaultCore, record.config);
    if (check.kind === 'mismatch') {
      fail('mismatch');
      return;
    }
    if (check.kind !== 'protected') {
      fail('offline');
      return;
    }
    const nonce = await readSafeNonce(pair, record.config.safe);
    if (nonce === null) {
      fail('offline');
      return;
    }

    const tx: SafeTxFields = {
      chainId: deps.chain.id,
      safe: record.config.safe,
      to: input.to,
      value: input.value,
      data: input.data,
      operation: 'call',
      nonce,
    };
    const signed = await deps.vaultSigner.signSafeTx({ signer: deps.account.signer, tx });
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
    const request = await deps.pairing.pairRelease(
      String(deps.chain.id),
      safeTxInput(tx),
      signed.signature,
    );
    if (request.status === 'failed') {
      fail(releaseFailureOf(request.reason));
      return;
    }
    const expiresAtMs = deps.nowMs() + releaseWindowMs;
    pending = { tx, ownerSignature: signed.signature, record, expiresAtMs };
    set({ kind: 'waiting', parts: request.parts, expiresAtMs });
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
    // The chain decides whether this request is still the next one the vault will take.
    const nonce = await readSafeNonce(pair, config.safe);
    if (nonce === null) {
      fail('offline');
      return;
    }
    if (nonce !== waiting.tx.nonce) {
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
        set({ kind: 'sent', hash: result.hash });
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
      if (state.get().stage.kind === 'failed' || state.get().stage.kind === 'sent') {
        set({ kind: 'idle' });
      }
    },
  };
}
