import { getAddress, isAddressEqual, zeroAddress, type Address, type Hex } from 'viem';

import type { PairedState, PairFailureReason, SafeTxInput } from '../../modules/signer';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import {
  sameSafeTx,
  type MessageOutcome,
  type ReplaceGuardianOutcome,
  type SafeTxFields,
  type VaultSigner,
} from '../signing/native';
import { createStore, type Store } from '../store/store';
import { readHasCode, readVaultNonce } from '../vaults/chainRead';
import type { VaultCore } from '../vaults/core';
import { readSafeLists } from '../vaults/recovery';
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
  | {
      kind: 'review';
      peerLabel: string;
      hash: string;
      /** Set when the request replaces this phone as the guardian: who takes its place. */
      replacement?: { newGuardian: Address };
    }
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
  vaultSigner: Pick<VaultSigner, 'signSafeTx' | 'signReplaceGuardian'>;
  /** What the native side recognises. The app never writes it. */
  paired: () => PairedState;
  pairing: Pick<Vault, 'pairReleaseRead' | 'pairReleaseAnswer'>;
  wait?: (ms: number) => Promise<void>;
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

interface Replacement {
  newGuardian: Address;
  /** Where the batch deploys the new canceller. */
  canceller: Address;
  owners: readonly Address[];
  modules: readonly Address[];
}

interface Pending {
  input: SafeTxInput;
  tx: SafeTxFields;
  config: VaultConfig;
  replacement: Replacement | null;
}

/** swapOwner(address,address,address): the replacement is the one admin call a guardian is asked to approve. */
const swapOwnerSelector = 'e318b52b';

/**
 * The owner a batch swaps in, if it holds exactly one swapOwner call with a clean address. More than one,
 * or none, is not a replacement this phone can read, so it is not one it approves.
 */
function swappedIn(data: Hex): Address | null {
  const body = data.slice(2).toLowerCase();
  const found: number[] = [];
  for (
    let at = body.indexOf(swapOwnerSelector);
    at !== -1;
    at = body.indexOf(swapOwnerSelector, at + 1)
  ) {
    if (at % 2 === 0) found.push(at);
  }
  const [only] = found;
  if (found.length !== 1 || only === undefined) return null;
  const start = only + swapOwnerSelector.length + 2 * 64;
  const word = body.slice(start, start + 64);
  if (word.length !== 64 || !/^0{24}[0-9a-f]{40}$/.test(word)) return null;
  return getAddress(`0x${word.slice(24)}`);
}

function carriesTx(
  outcome: MessageOutcome,
): outcome is Extract<ReplaceGuardianOutcome, { kind: 'signed' }> {
  return 'tx' in outcome;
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
    const onChain = await readVaultNonce(pair, deps.vaultCore, config, deps.wait);
    if (onChain === 'mismatch') return 'mismatch';
    if (onChain === null) return 'offline';
    return onChain === nonce ? null : 'stale';
  }

  /**
   * A batch the main phone asks this phone to sign is a replacement only if it is exactly the one the core
   * builds from fresh reads of the vault for the guardian it names. Anything more or less, such as an extra
   * owner or a changed threshold, is not what the two phones agreed and is refused.
   */
  async function readReplacement(
    tx: SafeTxFields,
    config: VaultConfig,
  ): Promise<Replacement | GuardianReleaseFailure> {
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) return 'offline';
    const lists = await readSafeLists(pair, config.safe);
    if (lists === null) return 'offline';
    const newGuardian = swappedIn(tx.data);
    if (
      newGuardian === null ||
      isAddressEqual(newGuardian, zeroAddress) ||
      isAddressEqual(newGuardian, config.owner) ||
      isAddressEqual(newGuardian, deps.account.address)
    ) {
      return 'tampered';
    }
    // The owner drew the canceller's salt at random, so this phone cannot rebuild the batch alone; the core
    // takes the salt from the proposal and accepts it only if every other byte is what it builds itself.
    const built = deps.vaultCore.replaceGuardianMatching(
      config,
      lists.owners,
      lists.modules,
      newGuardian,
      tx.nonce,
      tx,
    );
    if (built === null || !sameSafeTx(built.tx, tx)) return 'tampered';
    // The owner's phone checks this too, but a canceller address that already holds code makes the batch
    // revert, so this phone does not sign what cannot run.
    const deployed = await readHasCode(pair, built.after.canceller);
    if (deployed === null) return 'offline';
    if (deployed) return 'stale';
    return {
      newGuardian,
      canceller: built.after.canceller,
      owners: lists.owners,
      modules: lists.modules,
    };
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
    let replacement: Replacement | null = null;
    if (tx.operation === 'delegate_call') {
      const read = await readReplacement(tx, config);
      if (typeof read === 'string') {
        fail(read);
        return;
      }
      replacement = read;
    }
    pending = { input: request.safeTx, tx, config, replacement };
    const shown = {
      kind: 'review',
      peerLabel: paired.peer.peerLabel,
      hash: `0x${request.hash}`,
    } as const;
    set(
      replacement === null
        ? shown
        : { ...shown, replacement: { newGuardian: replacement.newGuardian } },
    );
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
    const { replacement } = waiting;
    if (replacement !== null) {
      // The lists the request was checked against must still be the chain's, or the signature would be for a vault that moved.
      const pair = deps.access.signingPair(deps.chain);
      const lists = pair === null ? null : await readSafeLists(pair, waiting.config.safe);
      if (pair === null || lists === null) {
        fail('offline');
        return;
      }
      if (
        lists.owners.join() !== replacement.owners.join() ||
        lists.modules.join() !== replacement.modules.join()
      ) {
        fail('stale');
        return;
      }
      // Read again now: the canceller's address may have been taken since the request was shown.
      const deployed = await readHasCode(pair, replacement.canceller);
      if (deployed === null) {
        fail('offline');
        return;
      }
      if (deployed) {
        fail('stale');
        return;
      }
    }
    const signed =
      replacement === null
        ? await deps.vaultSigner.signSafeTx({ signer: deps.account.signer, tx: waiting.tx })
        : await deps.vaultSigner.signReplaceGuardian({
            signer: deps.account.signer,
            config: waiting.config,
            owners: replacement.owners,
            modules: replacement.modules,
            newGuardian: replacement.newGuardian,
            safeNonce: waiting.tx.nonce,
            proposed: waiting.tx,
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
    // The signature must be over the owner's transaction and nothing else, or the owner's phone would be
    // handed an answer to a request it never made.
    if (replacement !== null && !(carriesTx(signed) && sameSafeTx(signed.tx, waiting.tx))) {
      fail('tampered');
      return;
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
