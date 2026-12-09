import type { Address } from 'viem';

import type { PairedState, PairFailureReason, SafeTxInput } from '../../modules/signer';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { SafeTxFields, VaultSigner } from '../signing/native';
import { createStore, type Store } from '../store/store';
import { readSafeNonce, verifyVault } from '../vaults/chainRead';
import type { VaultCore } from '../vaults/core';
import { releaseFailureOf, safeTxInput } from '../vaults/release';
import type { VaultConfig } from '../vaults/types';
import type { Vault } from '../vault/vault';
import type { WalletAccount } from '../wallet/services';
import { guardedVault } from './controller';

export type GuardianReleaseFailure =
  /** Not paired for a vault, or this install cannot take the part. A decoy persona ends here too. */
  | 'unavailable'
  | 'offline'
  | 'locked'
  | 'expired'
  /** The request is not what the main phone signed, or not from it. */
  | 'tampered'
  /** A request for a vault this phone is not the recorded guardian of. */
  | 'wrong-vault'
  | 'wrong-network'
  /** The vault's transaction number is not the one the request was signed for. */
  | 'stale'
  /** The vault on the chain is not the one the two phones agreed on. */
  | 'mismatch'
  | 'unreadable'
  | 'blocked'
  | 'failed';

export type GuardianReleaseStage =
  | { kind: 'idle' }
  | { kind: 'checking' }
  /** The request passed every check. The native sheet shows what the core reads from the same bytes. */
  | { kind: 'review'; peerLabel: string; hash: string }
  | { kind: 'signing' }
  /** The signature frame for the main phone to scan. */
  | { kind: 'answered'; parts: readonly string[] }
  /** Nothing was sent: the user said no or closed the sheet. */
  | { kind: 'declined' }
  | { kind: 'failed'; reason: GuardianReleaseFailure; reasons?: readonly string[] };

export interface GuardianReleaseState {
  stage: GuardianReleaseStage;
}

export interface GuardianReleaseDeps {
  chain: SupportedChain;
  /** This phone's only account. */
  account: WalletAccount;
  access: ChainAccess;
  vaultCore: VaultCore;
  vaultSigner: Pick<VaultSigner, 'signSafeTx'>;
  /** What the native side recognises. The app never writes it. */
  paired: () => PairedState;
  pairing: Pick<Vault, 'pairReleaseRead' | 'pairReleaseAnswer'>;
}

export interface GuardianRelease {
  state: Store<GuardianReleaseState>;
  /** Reads what was scanned from the main phone and checks it against the chain. */
  receive: (parts: string[]) => Promise<void>;
  /** Signs on the native sheet and builds the answer for the main phone. */
  approve: () => Promise<void>;
  decline: () => void;
  reset: () => void;
}

interface Pending {
  input: SafeTxInput;
  tx: SafeTxFields;
  config: VaultConfig;
}

/** Why the signer refused to read a request. A vault it does not guard is the main phone's mistake or an attack, never a transient fault. */
function readFailure(reason: PairFailureReason): GuardianReleaseFailure {
  if (reason === 'bad_params' || reason === 'plan_mismatch') return 'wrong-vault';
  const failure = releaseFailureOf(reason);
  const carried: readonly GuardianReleaseFailure[] = [
    'unavailable',
    'locked',
    'expired',
    'tampered',
    'unreadable',
  ];
  return carried.find((entry) => entry === failure) ?? 'failed';
}

function fieldsOf(chainId: number, input: SafeTxInput): SafeTxFields {
  return {
    chainId,
    safe: input.safe as Address,
    to: input.to as Address,
    value: BigInt(input.value),
    data: `0x${input.data}`,
    operation: input.operation,
    nonce: BigInt(input.nonce),
  };
}

/**
 * Co-signing a withdrawal on the guardian. The signer has already checked who sent the request,
 * that it is fresh and that the vault is one this phone guards; this reads the chain to see that
 * the vault is as agreed and the request is the next one it will take, and only then offers it.
 * The user approves on the native sheet, which shows what the core reads from the same bytes it
 * signs. Declining sends nothing.
 */
export function createGuardianRelease(deps: GuardianReleaseDeps): GuardianRelease {
  const state = createStore<GuardianReleaseState>({ stage: { kind: 'idle' } });
  let pending: Pending | null = null;

  const set = (stage: GuardianReleaseStage): void => {
    state.set({ stage });
  };
  const fail = (reason: GuardianReleaseFailure, reasons?: readonly string[]): void => {
    pending = null;
    set(reasons === undefined ? { kind: 'failed', reason } : { kind: 'failed', reason, reasons });
  };

  /** Null when the vault is as agreed and the request is the next one; otherwise why not. */
  async function checkChain(
    config: VaultConfig,
    nonce: bigint,
  ): Promise<GuardianReleaseFailure | null> {
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) return 'offline';
    const check = await verifyVault(pair, deps.vaultCore, config);
    if (check.kind === 'mismatch') return 'mismatch';
    if (check.kind !== 'protected') return 'offline';
    const onChain = await readSafeNonce(pair, config.safe);
    if (onChain === null) return 'offline';
    return onChain === nonce ? null : 'stale';
  }

  async function receive(parts: string[]): Promise<void> {
    const { stage } = state.get();
    if (stage.kind === 'checking' || stage.kind === 'signing') return;
    set({ kind: 'checking' });
    const paired = deps.paired();
    const config = guardedVault(paired, deps.chain.id);
    if (paired.peer === null || config === null) {
      fail('unavailable');
      return;
    }
    const request = await deps.pairing.pairReleaseRead(parts);
    if (request.status === 'failed') {
      fail(readFailure(request.reason));
      return;
    }
    if (Number(request.chainId) !== deps.chain.id) {
      fail('wrong-network');
      return;
    }
    if (
      request.safeTx.safe.toLowerCase() !== config.safe.toLowerCase() ||
      config.guardian.toLowerCase() !== deps.account.address.toLowerCase()
    ) {
      fail('wrong-vault');
      return;
    }
    const tx = fieldsOf(deps.chain.id, request.safeTx);
    const refusal = await checkChain(config, tx.nonce);
    if (refusal !== null) {
      fail(refusal);
      return;
    }
    pending = { input: request.safeTx, tx, config };
    set({ kind: 'review', peerLabel: paired.peer.peerLabel, hash: `0x${request.hash}` });
  }

  async function approve(): Promise<void> {
    const waiting = pending;
    if (waiting === null || state.get().stage.kind !== 'review') return;
    set({ kind: 'signing' });
    // A fresh read at the moment of approval: the screen may have been open for minutes.
    const refusal = await checkChain(waiting.config, waiting.tx.nonce);
    if (refusal !== null) {
      fail(refusal);
      return;
    }
    const signed = await deps.vaultSigner.signSafeTx({
      signer: deps.account.signer,
      tx: waiting.tx,
    });
    switch (signed.kind) {
      case 'cancelled':
        pending = null;
        set({ kind: 'declined' });
        return;
      case 'locked': {
        fail('locked');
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
    const answer = await deps.pairing.pairReleaseAnswer(
      String(deps.chain.id),
      safeTxInput(waiting.tx),
      signed.signature,
    );
    if (answer.status === 'failed') {
      const reason = releaseFailureOf(answer.reason);
      fail(reason === 'tampered' || reason === 'locked' ? reason : 'failed');
      return;
    }
    pending = null;
    set({ kind: 'answered', parts: answer.parts });
  }

  return {
    state,
    receive,
    approve,
    decline: () => {
      pending = null;
      set({ kind: 'declined' });
    },
    reset: () => {
      pending = null;
      set({ kind: 'idle' });
    },
  };
}
