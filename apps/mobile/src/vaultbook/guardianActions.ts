import type { Hex } from 'viem';

import type { GuardianTxResult } from '../../modules/signer';
import { awaitReceipt } from '../vaults/chainRead';
import { broadcastTransaction } from '../send/broadcast';
import {
  agreedCalls,
  onFreshPairs,
  readGuardianFee,
  readSweepL1Reserve,
  vaultChain,
  vaultPair,
} from './chain';
import { sleeper, type AdapterDeps } from './deps';
import type { ReaderPair } from '../rpc/access';
import { failReasonOf, operationFailure } from './failures';
import {
  readReplacement,
  recheckReplacement,
  replacementInput,
  txOf,
  type GuardianReplacement,
} from './guardianReplacement';
import { heldVault, pickWalletAccount, type Held } from './held';
import { vaultChainId } from './network';
import type { HandoverCode, ReleaseRequest, StopRequest, StopStep } from './service';
import type { Snapshotter } from './snapshot';
import { normalId } from './signerBook';
import type { FailReason, Outcome } from './types';
import { displayVaultName } from '../components/vaultName';

// The core prices a stop at this many gas units; a bigger limit only locks up more of the balance.
const cancelGasLimit = 150_000n;
const transferGasLimit = 21_000n;
const settleAttempts = 60;
// How long the owner's phone shows the vault code. The signer decides how long it stays good.
const handoverShownSeconds = 600;

const ok = <T>(value: T): Outcome<T> => ({ ok: true, value });
const fail = (reason: FailReason): Outcome<never> => ({ ok: false, reason });

const word = (hex: Hex): bigint => BigInt(hex);

type SignedFailure = Exclude<GuardianTxResult, { status: 'signed' | 'stale' }>;

function declined(result: SignedFailure): FailReason {
  return result.status === 'failed' ? failReasonOf(result.reason) : 'rejected';
}

/** A guardian price read on fresh pairs until the sources answer alike, else why they did not. */
async function pricedOn<T extends object>(
  pairs: () => ReaderPair | null,
  read: (pair: ReaderPair) => Promise<T | 'sources-disagree' | null>,
): Promise<T | 'sources-disagree' | 'offline'> {
  let failure: 'sources-disagree' | 'offline' = 'offline';
  const priced = await onFreshPairs(pairs, async (pair) => {
    const answer = await read(pair);
    if (answer !== 'sources-disagree') return answer;
    failure = 'sources-disagree';
    return null;
  });
  return priced ?? failure;
}

export function createGuardianActions(deps: AdapterDeps, snap: Pick<Snapshotter, 'changed'>) {
  const sleep = sleeper(deps);
  let waiting: { chainId: string; safe: string; replacement: GuardianReplacement | null } | null =
    null;

  async function guarded(vaultId: string, withInactive = false): Promise<Held | null> {
    return heldVault(deps, vaultId, 'guardian', withInactive);
  }

  /** Sends what the signer signed and waits until the chain has taken it. */
  async function broadcast(signedTx: string): Promise<Outcome<void>> {
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    const raw: Hex = signedTx.startsWith('0x') ? (signedTx as Hex) : `0x${signedTx}`;
    const sent = await broadcastTransaction(deps.access, vaultChain(), raw);
    if (!sent.ok) return fail(operationFailure({ kind: 'broadcast-failed', reason: sent.reason }));
    const look = await awaitReceipt(pair, sent.hash, settleAttempts, sleep);
    if (look.kind === 'reverted') return fail('unknown');
    return look.kind === 'pending' ? fail('timeout') : ok(undefined);
  }

  async function stop(
    request: StopRequest,
    onStep: (step: StopStep) => void,
  ): Promise<Outcome<void>> {
    const held = await guarded(request.vaultId);
    if (held === null) return fail('not-paired');
    const { config } = held;
    // The Delay's counters can move between the read and the signature, so a stale answer reads once more.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      onStep('adding-fees');
      const pair = vaultPair(deps.access);
      if (pair === null) return fail('offline');
      const reads = await deps.vault.guardianCancelReads(String(vaultChainId), config.safe);
      if (reads.status === 'failed') return fail(failReasonOf(reads.reason));
      const answers = await agreedCalls(pair, reads.reads);
      const [txWord, queueWord] = answers ?? [];
      if (txWord === undefined || queueWord === undefined) return fail('offline');
      const txNonce = word(txWord);
      const queueNonce = word(queueWord);
      const newTxNonce = request.target === 'all' ? queueNonce : request.target.nonce + 1n;
      // Already ran, or nothing is waiting: there is nothing left to stop.
      if (!(txNonce < newTxNonce && newTxNonce <= queueNonce)) return fail('expired');
      const priced = await pricedOn(
        () => vaultPair(deps.access),
        (fresh) => readGuardianFee(fresh, config.guardian, cancelGasLimit),
      );
      if (typeof priced === 'string') return fail(priced);
      if (priced.balance < cancelGasLimit * priced.maxFeePerGas) return fail('short-of-fee');
      onStep('signing');
      const signed = await deps.vault.guardianCancel(
        String(vaultChainId),
        config.safe,
        newTxNonce.toString(),
        answers ?? [],
        priced.fee,
      );
      if (signed.status === 'stale') continue;
      if (signed.status !== 'signed') return fail(declined(signed));
      onStep('sending');
      const sent = await broadcast(signed.signedTx);
      if (sent.ok) snap.changed();
      return sent;
    }
    return fail('unknown');
  }

  /** Moves what the guardian key holds, less the fee, to a wallet account of this phone. */
  async function sweep(held: Held): Promise<Outcome<'swept' | 'nothing'>> {
    if (vaultPair(deps.access) === null) return fail('offline');
    const to = await pickWalletAccount(deps);
    if (to === null) return fail('unavailable');
    const priced = await pricedOn(
      () => vaultPair(deps.access),
      async (fresh) => {
        const fee = await readGuardianFee(fresh, held.config.guardian, transferGasLimit);
        if (fee === null || fee === 'sources-disagree') return fee;
        const l1Reserve = await readSweepL1Reserve(fresh, to.address, fee);
        return l1Reserve === null ? null : { ...fee, l1Reserve };
      },
    );
    if (typeof priced === 'string') return fail(priced);
    const gasCost = transferGasLimit * priced.maxFeePerGas;
    if (priced.balance <= gasCost) return ok('nothing');
    // The node refuses a transfer whose value and fees, the layer-one data fee included, exceed the balance.
    const spendable = priced.balance - priced.l1Reserve;
    // Money the fee estimate would swallow is not given up: the vault is kept so the sweep can be tried again.
    if (spendable <= gasCost) return fail('unknown');
    const signed = await deps.vault.guardianSweep(
      String(vaultChainId),
      held.config.safe,
      to.walletId,
      spendable.toString(),
      priced.fee,
    );
    if (signed.status === 'stale') return fail('unknown');
    if (signed.status !== 'signed') return fail(declined(signed));
    const sent = await broadcast(signed.signedTx);
    return sent.ok ? ok('swept') : sent;
  }

  async function returnLeftover(vaultId: string): Promise<Outcome<void>> {
    const held = await guarded(vaultId);
    if (held === null) return fail('not-paired');
    const swept = await sweep(held);
    if (!swept.ok) return swept;
    snap.changed();
    return ok(undefined);
  }

  async function forget(held: Held): Promise<Outcome<void>> {
    const swept = await sweep(held);
    if (!swept.ok) return swept;
    const gone = await deps.vault.pairForget(String(vaultChainId), held.config.safe);
    if (gone.status === 'declined') return fail('rejected');
    if (gone.status === 'failed') return fail(failReasonOf(gone.reason));
    await deps.book.refresh();
    snap.changed();
    return ok(undefined);
  }

  async function stopGuarding(vaultId: string): Promise<Outcome<void>> {
    const held = await guarded(vaultId);
    return held === null ? fail('not-paired') : forget(held);
  }

  async function removeReplaced(vaultId: string): Promise<Outcome<void>> {
    const held = await guarded(vaultId, true);
    return held === null ? fail('not-paired') : forget(held);
  }

  async function verifyReleaseRequest(parts: readonly string[]): Promise<Outcome<ReleaseRequest>> {
    waiting = null;
    const read = await deps.vault.pairReleaseRead([...parts]);
    if (read.status === 'failed') return fail(failReasonOf(read.reason));
    // A change of guardian is a batch the core can rebuild and compare. Any other call with data is not
    // something the screen can show in plain words, so it is not offered.
    const replacing = read.safeTx.operation === 'delegate_call';
    if (!replacing && (read.safeTx.operation !== 'call' || read.safeTx.data !== '')) {
      return fail('invalid');
    }
    const expiresAt = Number(read.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt * 1000 <= deps.nowMs()) return fail('expired');
    const { book } = await deps.book.refresh();
    const pairing = book.vaults
      .filter((entry) => entry.role === 'guardian' && entry.state.kind !== 'inactive')
      .find(
        (entry) =>
          entry.vault.chainId === read.chainId &&
          entry.vault.safe.toLowerCase() === read.safeTx.safe.toLowerCase(),
      );
    const owner = book.pairings.find(
      (entry) => pairing !== undefined && normalId(entry.id) === normalId(pairing.pairingId),
    );
    if (pairing === undefined || owner === undefined) return fail('no-matching-key');
    const names = {
      ownerName: displayVaultName(owner.peerLabel),
      vaultName: displayVaultName(owner.ownerName),
      expiresAt,
    };
    if (replacing) {
      const held = await guarded(pairing.pairingId);
      if (held === null) return fail('no-matching-key');
      const replacement = await readReplacement(
        deps,
        held.config,
        txOf(Number(read.chainId), read.safeTx),
      );
      if (!replacement.ok) return fail(replacement.reason);
      waiting = { chainId: read.chainId, safe: read.safeTx.safe, replacement: replacement.value };
      return ok({ kind: 'replacement', ...names });
    }
    waiting = { chainId: read.chainId, safe: read.safeTx.safe, replacement: null };
    return ok({
      kind: 'payment',
      ...names,
      value: BigInt(read.safeTx.value),
      to: read.safeTx.to,
    });
  }

  async function approveRelease(): Promise<Outcome<readonly string[]>> {
    const request = waiting;
    if (request === null) return fail('expired');
    const { replacement } = request;
    if (replacement !== null) {
      const moved = await recheckReplacement(deps, replacement);
      if (moved !== null) {
        waiting = null;
        return fail(moved);
      }
    }
    const result = await deps.vault.pairReleaseApprove(
      request.chainId,
      request.safe,
      replacement === null ? null : replacementInput(replacement),
    );
    waiting = null;
    switch (result.status) {
      case 'approved':
        return ok(result.parts);
      case 'rejected':
      case 'blocked':
        return fail('rejected');
      case 'stale':
        return fail('expired');
      case 'failed':
        return fail(failReasonOf(result.reason));
    }
  }

  async function handoverCode(vaultId: string): Promise<Outcome<HandoverCode>> {
    // The owner hands a vault on after replacing its guardian; a guardian shows its own vault code.
    // The signer decides whether it can make either.
    const owned = await heldVault(deps, vaultId, 'owner', true);
    const held = owned ?? (await heldVault(deps, vaultId, 'guardian', true));
    if (held === null) return fail('not-paired');
    const frames =
      owned === null
        ? await deps.vault.pairVaultCode(String(vaultChainId), held.config.safe)
        : await deps.vault.pairMove(String(vaultChainId), held.config.safe);
    if (frames.status === 'failed') return fail(failReasonOf(frames.reason));
    return ok({
      parts: frames.parts,
      expiresAt: Math.floor(deps.nowMs() / 1000) + handoverShownSeconds,
    });
  }

  return {
    stop,
    stopGuarding,
    removeReplaced,
    returnLeftover,
    verifyReleaseRequest,
    approveRelease,
    declineRelease: () => {
      waiting = null;
    },
    handoverCode,
  };
}
