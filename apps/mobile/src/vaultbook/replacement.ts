import { getAddress, isAddressEqual, type Address, type Hex } from 'viem';

import type { SafeTxFields } from '../signing/native';
import { coreRiskSubjects } from '../signing/riskSubjects';
import { sameSafeTx } from '../signing/native';
import { updateVault } from '../store/persona';
import {
  awaitReceipt,
  readHasCode,
  readSafeNonce,
  receiptPollMs,
  verifyVault,
} from '../vaults/chainRead';
import { sendCall } from '../vaults/operations';
import { readSafeLists, verifyRecoveryCandidate } from '../vaults/recovery';
import type { VaultConfig } from '../vaults/types';
import { vaultChain, vaultPair } from './chain';
import { sleeper, type AdapterDeps } from './deps';
import { failReasonOf, signingFailure } from './failures';
import { heldVault, ownerSigner, type Held } from './held';
import { vaultChainId } from './network';
import { releaseWindowMs, safeTxInput, sameAddresses } from './safeTx';
import { normalId } from './signerBook';
import type { FailReason, Outcome } from './types';

const confirmAttempts = 60;
// A node that has not caught up with the block yet still answers with the old vault for a moment.
const settleAttempts = 10;
const readRetries = 3;

/** What the owner's phone does after the old guardian's reply: send it on, or ask for the reply again. */
export type Finished =
  | { kind: 'done'; guardianLabel: string; vaultId: string }
  /** The scan was not the reply to this request. The request stays open for the real one. */
  | { kind: 'again'; reason: FailReason }
  | { kind: 'failed'; reason: FailReason };

export interface ReplacementHooks {
  /** Something in the book or on chain changed; open screens read again. */
  changed: () => void;
}

interface Pending {
  tx: SafeTxFields;
  ownerSignature: Hex;
  held: Held;
  owners: readonly Address[];
  modules: readonly Address[];
  after: VaultConfig;
  guardianLabel: string;
  expiresAtMs: number;
}

/**
 * The owner's side of replacing a guardian, once the new guardian is paired. The vault and the new
 * guardian come from the signer's book; this reads the chain, has the signer build and sign the
 * replacement, carries it to the old guardian and back, and sends only what the old guardian's own
 * signature for exactly that request completes. The new guardian is recorded only once two chain
 * sources and the core agree the vault now has it.
 */
export function createReplacement(
  deps: AdapterDeps,
  target: { vaultId: string; successorId: string },
  hooks: ReplacementHooks,
) {
  const sleep = sleeper(deps);
  let pending: Pending | null = null;

  const failed = (reason: FailReason): Outcome<never> => ({ ok: false, reason });
  // Trying again from a stop starts a new pairing, so a node that turns one burst away is asked
  // again here instead.
  async function settled<T>(read: () => Promise<T | null>): Promise<T | null> {
    let value = await read();
    for (let retry = 0; retry < readRetries && value === null; retry += 1) {
      await sleep(receiptPollMs);
      value = await read();
    }
    return value;
  }
  const fail = (reason: FailReason): Finished => {
    pending = null;
    return { kind: 'failed', reason };
  };

  async function prepare(): Promise<Outcome<{ parts: readonly string[]; expiresAt: number }>> {
    pending = null;
    const held = await heldVault(deps, target.vaultId, 'owner');
    const signer = held === null ? null : ownerSigner(held.pairing);
    const { book } = await deps.book.refresh();
    const successor = book.pairings.find(
      (entry) => normalId(entry.id) === normalId(target.successorId) && entry.role === 'owner',
    );
    if (held === null || signer === null || successor === undefined) return failed('not-paired');
    const { config } = held;
    const pair = vaultPair(deps.access);
    if (pair === null) return failed('offline');
    const check = await verifyVault(pair, deps.vaultCore, config);
    if (check.kind === 'mismatch') return failed('mismatch');
    if (check.kind !== 'protected') return failed('offline');
    const [lists, nonce] = await Promise.all([
      settled(() => readSafeLists(pair, config.safe)),
      settled(() => readSafeNonce(pair, config.safe)),
    ]);
    if (lists === null || nonce === null) return failed('offline');
    const newGuardian = getAddress(successor.peer);
    // The signer builds the replacement from its book and signs that same transaction, so this phone uses what
    // comes back; building it here too would draw another salt and the signature would not fit.
    const signed = await deps.vaultSigner.signReplaceGuardian({
      walletId: signer,
      config,
      owners: lists.owners,
      modules: lists.modules,
      newGuardian,
      safeNonce: nonce,
      successor: successor.id,
    });
    if (signed.kind !== 'signed') return failed(signingFailure(signed));
    // What the signer built must also be what the core builds for this vault and guardian from the same reads.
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
      return failed('mismatch');
    }
    // Another attempt may already have deployed it, or someone put code there first; the batch would revert.
    const deployed = await settled(() => readHasCode(pair, signed.after.canceller));
    if (deployed === null) return failed('offline');
    if (deployed) return failed('stale');
    const request = await deps.vault.pairRelease(
      String(vaultChainId),
      safeTxInput(signed.tx),
      signed.signature,
    );
    if (request.status === 'failed') return failed(failReasonOf(request.reason));
    const expiresAtMs = deps.nowMs() + releaseWindowMs;
    pending = {
      tx: signed.tx,
      ownerSignature: signed.signature,
      held,
      owners: lists.owners,
      modules: lists.modules,
      after: signed.after,
      guardianLabel: successor.peerLabel,
      expiresAtMs,
    };
    return { ok: true, value: { parts: request.parts, expiresAt: Math.floor(expiresAtMs / 1000) } };
  }

  async function finish(parts: readonly string[]): Promise<Finished> {
    const waiting = pending;
    if (waiting === null || deps.nowMs() >= waiting.expiresAtMs) return fail('expired');
    const { config } = waiting.held;
    const answer = await deps.vault.pairReleaseAccept(
      String(vaultChainId),
      safeTxInput(waiting.tx),
      [...parts],
    );
    // A scan that is not the answer leaves the request open for the real one.
    if (answer.status === 'failed') return { kind: 'again', reason: failReasonOf(answer.reason) };
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    // The chain decides whether this is still the next transaction and the same owners and modules.
    const [nonce, lists] = await Promise.all([
      readSafeNonce(pair, config.safe),
      readSafeLists(pair, config.safe),
    ]);
    if (nonce === null || lists === null) return fail('offline');
    if (
      nonce !== waiting.tx.nonce ||
      !sameAddresses(lists.owners, waiting.owners) ||
      !sameAddresses(lists.modules, waiting.modules)
    ) {
      return fail('stale');
    }
    const signer = ownerSigner(waiting.held.pairing);
    const call = deps.vaultCore.execCall(
      waiting.tx,
      [config.owner, config.guardian],
      [
        { signer: config.owner, signature: waiting.ownerSignature },
        { signer: config.guardian, signature: `0x${answer.signature}` },
      ],
    );
    if (call === null || signer === null) return fail('invalid');
    pending = null;
    const sent = await sendCall(
      {
        access: deps.access,
        signer: deps.signer,
        verdict: deps.backend.verdict,
        risk: deps.backend.risk,
        riskSubjects: coreRiskSubjects,
      },
      { chain: vaultChain(), from: config.owner, walletId: signer, call },
    );
    if (sent.kind !== 'sent') return fail(sendFailure(sent));
    const look = await awaitReceipt(pair, sent.hash, confirmAttempts, sleep);
    if (look.kind === 'reverted') return fail('reverted');
    if (look.kind === 'pending') return fail('timeout');
    const unsettled = await settleReplacement(deps, waiting.after, waiting.guardianLabel);
    if (unsettled !== null) return fail(unsettled);
    hooks.changed();
    return {
      kind: 'done',
      guardianLabel: waiting.guardianLabel,
      vaultId: await movedVaultId(deps, config.safe, target.vaultId),
    };
  }

  return { prepare, finish };
}

/** The chain must show the vault with the new guardian before the signer applies the new pin. */
async function settleReplacement(
  deps: AdapterDeps,
  after: VaultConfig,
  guardianLabel: string,
): Promise<FailReason | null> {
  const sleep = sleeper(deps);
  const pair = vaultPair(deps.access);
  if (pair === null) return 'offline';
  for (let attempt = 0; attempt < settleAttempts; attempt += 1) {
    const check = await verifyVault(pair, deps.vaultCore, after);
    if (check.kind === 'unavailable') return 'offline';
    if (check.kind === 'protected') {
      const kept = await deps.vault.pairReplaced(String(after.chainId), after.safe, [
        ...check.evidence,
      ]);
      if (kept.status !== 'ok') return 'unknown';
      deps.persona.set((persona) =>
        updateVault(persona, after.safe, (record) => ({ ...record, config: after, guardianLabel })),
      );
      return null;
    }
    await sleep(receiptPollMs);
  }
  return 'mismatch';
}

/** The vault lives under the new guardian's pairing once the signer has applied the pin. */
async function movedVaultId(deps: AdapterDeps, safe: string, fallback: string): Promise<string> {
  const state = await deps.book.refresh();
  const active = state.book.vaults.find(
    (entry) =>
      entry.role === 'owner' &&
      entry.state.kind !== 'inactive' &&
      entry.vault.safe.toLowerCase() === safe.toLowerCase(),
  );
  return active?.pairingId ?? fallback;
}

export type Resumed =
  | { kind: 'none' }
  | { kind: 'done'; guardianLabel: string; vaultId: string }
  | { kind: 'failed'; reason: FailReason };

/**
 * A replacement that ran while the app was away or died before the new pin was applied: the vault no longer
 * reads as the book says. The chain is asked what the vault is now, and it counts only if that is a guardian
 * this owner paired. Nothing is requested or sent again; the signer only applies the pin it staged.
 */
export async function resumeReplacement(
  deps: AdapterDeps,
  vaultId: string,
  hooks: ReplacementHooks,
): Promise<Resumed> {
  const held = await heldVault(deps, vaultId, 'owner');
  if (held === null) return { kind: 'none' };
  const pair = vaultPair(deps.access);
  if (pair === null) return { kind: 'failed', reason: 'offline' };
  const { config } = held;
  const check = await verifyVault(pair, deps.vaultCore, config);
  if (check.kind === 'protected') return { kind: 'none' };
  if (check.kind === 'unavailable') return { kind: 'failed', reason: 'offline' };
  const chain = vaultChain();
  const seen = await verifyRecoveryCandidate(
    {
      access: deps.access,
      vaultCore: deps.vaultCore,
      chainFor: (id) => (id === chain.id ? chain : null),
    },
    { chainId: config.chainId, safe: config.safe },
    config.owner,
  );
  if (seen.kind === 'unreadable') return { kind: 'failed', reason: 'offline' };
  if (seen.kind !== 'verified') return { kind: 'failed', reason: 'mismatch' };
  const { book } = await deps.book.refresh();
  const successor = book.pairings.find(
    (entry) =>
      entry.role === 'owner' &&
      entry.peer.toLowerCase() === seen.guardian.toLowerCase() &&
      entry.own.toLowerCase() === config.owner.toLowerCase(),
  );
  if (successor === undefined) return { kind: 'failed', reason: 'mismatch' };
  const after: VaultConfig = {
    ...config,
    guardian: getAddress(seen.guardian),
    canceller: getAddress(seen.canceller),
  };
  const unsettled = await settleReplacement(deps, after, successor.peerLabel);
  if (unsettled !== null) return { kind: 'failed', reason: unsettled };
  hooks.changed();
  return {
    kind: 'done',
    guardianLabel: successor.peerLabel,
    vaultId: await movedVaultId(deps, config.safe, vaultId),
  };
}

function sendFailure(
  result: Exclude<Awaited<ReturnType<typeof sendCall>>, { kind: 'sent' }>,
): FailReason {
  switch (result.kind) {
    case 'cancelled':
    case 'blocked':
    case 'locked':
    case 'unavailable':
      return signingFailure(result);
    case 'unreachable':
      return 'offline';
    case 'short-of-fee':
      return 'short-of-fee';
    case 'would-fail':
      return 'unknown';
    case 'broadcast-failed':
      return result.reason === 'unreachable' ? 'offline' : 'unknown';
  }
}
