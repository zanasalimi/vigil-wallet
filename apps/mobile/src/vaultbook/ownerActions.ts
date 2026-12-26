import { isAddress, type Address, type Hex } from 'viem';

import { coreRiskSubjects } from '../signing/riskSubjects';
import type { SafeTxFields } from '../signing/native';
import { readBalance, readFees } from '../rpc/crossCheck';
import { prepareCallSettled } from '../send/prepare';
import { maxFeePerGas as feeCap } from '../send/fees';
import { isBackedUp, saveVault, updateVault } from '../store/persona';
import {
  awaitReceipt,
  lookReceipt,
  readSafeNonce,
  readVaultNonce,
  receiptPollMs,
} from '../vaults/chainRead';
import {
  sendCall,
  sendTopUp,
  sendVaultOperation,
  type OperationDeps,
  type OperationResult,
} from '../vaults/operations';
import { loadQueue, queueMemoryFor } from '../vaults/queue';
import { checkDeployed } from '../vaults/setup';
import type { ItemFields } from '../vaults/types';
import { vaultChain, vaultPair } from './chain';
import { sleeper, type AdapterDeps } from './deps';
import { failReasonOf, operationFailure, signingFailure } from './failures';
import { heldVault, ownerSigner, pickOwnerAccount, pickWalletAccount, type Held } from './held';
import { vaultChainId } from './network';
import { bookRecord } from './records';
import { releaseWindowMs, safeTxInput } from './safeTx';
import type { Prerequisites, SetupStep, TopUpPlan, TopUpTarget, WithdrawQuote } from './service';
import type { Snapshotter } from './snapshot';
import type { FailReason, Outcome } from './types';

const secondsPerHour = 3600;
const settleAttempts = 60;
const feeRereadMs = 1000;
// A plain transfer to a Safe runs its fallback, so it needs more than the 21,000 of a transfer to a person.
const vaultDepositGas = 100_000n;
// Any wallet account is a fine guardian for sizing the creation fee: only the reserve and the limit matter.
const sizingGuardian: Address = '0x000000000000000000000000000000000000dEaD';

const ok = <T>(value: T): Outcome<T> => ({ ok: true, value });
const fail = (reason: FailReason): Outcome<never> => ({ ok: false, reason });

const quoteFailures = {
  unreachable: 'offline',
  'sources-disagree': 'sources-disagree',
  'would-fail': 'unknown',
} as const;

interface PendingRelease {
  tx: SafeTxFields;
  ownerSignature: Hex;
  held: Held;
  expiresAtMs: number;
}

export function createOwnerActions(deps: AdapterDeps, snap: Pick<Snapshotter, 'changed'>) {
  const sleep = sleeper(deps);
  const opDeps = (): OperationDeps => ({
    access: deps.access,
    vaultCore: deps.vaultCore,
    signer: deps.signer,
    verdict: deps.backend.verdict,
    risk: deps.backend.risk,
    riskSubjects: coreRiskSubjects,
    sleep,
  });
  let pending: PendingRelease | null = null;
  // The last early release sent for each vault, kept so a second one cannot start while the first
  // may still land: both would carry the same Safe nonce, or the second would spend the first's funds.
  const sentReleases = new Map<string, { hash: Hex; nonce: bigint }>();

  async function releaseStillOpen(held: Held): Promise<boolean> {
    const key = held.config.safe.toLowerCase();
    const last = sentReleases.get(key);
    if (last === undefined) return false;
    const pair = vaultPair(deps.access);
    if (pair === null) return true;
    const look = await lookReceipt(pair, last.hash);
    if (look.kind === 'success' || look.kind === 'reverted') {
      sentReleases.delete(key);
      return false;
    }
    const nonce = await readSafeNonce(pair, held.config.safe);
    if (nonce !== null && nonce > last.nonce) {
      sentReleases.delete(key);
      return false;
    }
    return true;
  }

  async function owned(vaultId: string): Promise<Held | null> {
    return heldVault(deps, vaultId, 'owner');
  }

  async function settle(
    result: OperationResult,
    // A release must not be called done before both nodes show it mined and successful.
    mustConfirm = false,
  ): Promise<{ ok: true; hash: Hex } | { ok: false; reason: FailReason }> {
    if (result.kind !== 'sent') return { ok: false, reason: operationFailure(result) };
    const pair = vaultPair(deps.access);
    if (pair !== null) {
      const look = await awaitReceipt(pair, result.hash, settleAttempts, sleep);
      if (look.kind === 'reverted')
        return { ok: false, reason: mustConfirm ? 'reverted' : 'unknown' };
      if (look.kind === 'pending' && mustConfirm) {
        snap.changed();
        return { ok: false, reason: 'unconfirmed' };
      }
    } else if (mustConfirm) {
      return { ok: false, reason: 'unconfirmed' };
    }
    snap.changed();
    return { ok: true, hash: result.hash };
  }

  async function prerequisites(): Promise<Prerequisites> {
    const backedUp = isBackedUp(deps.persona.get().backup);
    const account = await pickOwnerAccount(deps);
    const pair = vaultPair(deps.access);
    const owner = account?.walletId ?? null;
    if (account === null || pair === null) return { backedUp, feeShortfall: null, owner };
    const plan = deps.vaultCore.plan({
      chainId: vaultChainId,
      owner: account.address,
      guardian: sizingGuardian,
      cooldownHours: 48,
      salt: deps.randomSalt(),
    });
    const read = () => Promise.all([readFees(pair), readBalance(pair, account.address)]);
    let [fees, balance] = await read();
    // A public node drops a read now and then, so it is asked once more before the check gives up.
    if (fees.kind === 'unavailable' || balance.kind === 'unavailable') {
      await sleep(feeRereadMs);
      [fees, balance] = await read();
    }
    if (!plan.ok || fees.kind === 'unavailable' || balance.kind === 'unavailable') {
      return { backedUp, feeShortfall: null, owner };
    }
    const needed =
      plan.gasReserve + plan.gasLimit * feeCap(fees.value.baseFee, fees.value.priorityFee);
    return {
      backedUp,
      feeShortfall: needed > balance.value ? needed - balance.value : 0n,
      owner,
    };
  }

  async function createVault(onStep: (step: SetupStep) => void): Promise<Outcome<void>> {
    onStep('creating');
    if (!isBackedUp(deps.persona.get().backup)) return fail('unavailable');
    if (vaultPair(deps.access) === null) return fail('offline');
    const { book } = await deps.book.refresh();
    const live = book.vaults.filter(
      (entry) => entry.role === 'owner' && entry.state.kind !== 'inactive',
    );
    if (live.length >= deps.vault.vaultLimits().owned) return fail('owned-full');
    if ((await pickOwnerAccount(deps)) === null) return fail('owned-full');
    const needs = await prerequisites();
    if (needs.feeShortfall === null) return fail('unavailable');
    if (needs.feeShortfall > 0n) return fail('short-of-fee');
    onStep('confirming');
    return ok(undefined);
  }

  async function continueSetup(onStep: (step: SetupStep) => void): Promise<Outcome<void>> {
    onStep('confirming');
    const { book } = await deps.book.refresh();
    const provisional = book.vaults.find(
      (entry) => entry.role === 'owner' && entry.state.kind === 'provisional',
    );
    if (provisional === undefined) return ok(undefined);
    const held = await owned(provisional.pairingId);
    const pair = vaultPair(deps.access);
    if (held === null) return fail('not-paired');
    if (pair === null) return fail('offline');
    for (let attempt = 0; attempt < settleAttempts; attempt += 1) {
      const look = await checkDeployed(
        { access: deps.access, vaultCore: deps.vaultCore },
        held.config,
      );
      if (look.kind === 'verified') {
        if (look.check.kind === 'mismatch') {
          await deps.vault.pairAbandon();
          snap.changed();
          return fail('mismatch');
        }
        if (look.check.kind === 'protected') {
          const pinned = await deps.vault.pairVerified(String(vaultChainId), held.config.safe, [
            ...look.check.evidence,
          ]);
          if (pinned.status === 'failed') return fail(failReasonOf(pinned.reason));
          deps.persona.set((persona) =>
            saveVault(persona, {
              ...bookRecord(persona, held),
              createdBlock: look.createdBlock,
              createdAtMs: deps.nowMs(),
            }),
          );
          snap.changed();
          return ok(undefined);
        }
      }
      await sleep(receiptPollMs);
    }
    return fail('timeout');
  }

  async function itemOf(held: Held, nonce: bigint): Promise<ItemFields | null> {
    const pair = vaultPair(deps.access);
    if (pair === null) return null;
    const load = await loadQueue(
      {
        pair,
        core: deps.vaultCore,
        vaultQueue: deps.backend.vaultQueue,
        sleep,
        memory: queueMemoryFor(deps.book),
      },
      bookRecord(deps.persona.get(), held),
    );
    if (load.kind !== 'ok') return null;
    return load.items.find((item) => item.nonce === nonce && item.executable)?.fields ?? null;
  }

  async function executeQueued(vaultId: string, nonce: bigint): Promise<Outcome<void>> {
    const held = await owned(vaultId);
    const signer = held === null ? null : ownerSigner(held.pairing);
    if (held === null || signer === null) return fail('not-paired');
    if (vaultPair(deps.access) === null) return fail('offline');
    const item = await itemOf(held, nonce);
    if (item === null) return fail('unavailable');
    const sent = await sendVaultOperation(opDeps(), {
      chain: vaultChain(),
      config: held.config,
      walletId: signer,
      operation: { kind: 'execute', item },
    });
    const settled = await settle(sent);
    return settled.ok ? ok(undefined) : fail(settled.reason);
  }

  function itemFor(to: string, value: bigint): ItemFields | null {
    return isAddress(to) ? { to, value, data: '0x', operation: 0 } : null;
  }

  async function quoteWithdraw(
    vaultId: string,
    value: bigint,
    to: string,
  ): Promise<Outcome<WithdrawQuote>> {
    const held = await owned(vaultId);
    const item = itemFor(to, value);
    if (held === null || item === null) return fail(held === null ? 'not-paired' : 'invalid');
    const hours = held.pairing.cooldownSecs / secondsPerHour;
    if (hours !== 24 && hours !== 48) return fail('unknown');
    const readyAt = Math.floor(deps.nowMs() / 1000) + held.pairing.cooldownSecs;
    const built = deps.vaultCore.queueCall(held.config, item);
    if (built === null) return fail('invalid');
    const prepared = await prepareCallSettled(
      deps.access,
      {
        chain: vaultChain(),
        from: held.config.owner,
        call: built,
        nativeToPlainAddress: false,
        assets: [],
        cautions: [],
      },
      sleep,
    );
    if (!prepared.ok) return fail(quoteFailures[prepared.reason.kind]);
    // Fail closed: a refused, timed-out or unsigned answer leaves the review saying it could not check.
    const verdict = await deps.backend
      .verdict({
        chainId: vaultChain().id,
        from: held.config.owner,
        unsignedTransaction: prepared.prepared.unsignedTransaction,
        headBlock: prepared.prepared.headBlock ?? null,
      })
      .catch(() => null);
    return ok({
      feeWei: prepared.prepared.maxTotalFee,
      hours,
      readyAt,
      simulated: verdict?.ok === true,
    });
  }

  async function startWithdraw(
    vaultId: string,
    value: bigint,
    to: string,
  ): Promise<Outcome<{ readyAt: number }>> {
    const held = await owned(vaultId);
    const signer = held === null ? null : ownerSigner(held.pairing);
    const item = itemFor(to, value);
    if (held === null || signer === null) return fail('not-paired');
    if (item === null) return fail('invalid');
    if (await releaseStillOpen(held)) return fail('release-pending');
    const sent = await sendVaultOperation(opDeps(), {
      chain: vaultChain(),
      config: held.config,
      walletId: signer,
      operation: { kind: 'queue', item },
    });
    if (sent.kind === 'sent' && sent.itemHash !== null) {
      const itemHash = sent.itemHash;
      deps.persona.set((persona) => {
        const known = persona.vaults.some(
          (entry) => entry.config.safe.toLowerCase() === held.config.safe.toLowerCase(),
        );
        const base = known ? persona : saveVault(persona, bookRecord(persona, held));
        return updateVault(base, held.config.safe, (entry) => ({
          ...entry,
          queuedHere: [...entry.queuedHere, itemHash],
        }));
      });
    }
    const settled = await settle(sent);
    if (!settled.ok) return fail(settled.reason);
    return ok({ readyAt: Math.floor(deps.nowMs() / 1000) + held.pairing.cooldownSecs });
  }

  async function startEarlyRelease(
    vaultId: string,
    value: bigint,
    to: string,
  ): Promise<Outcome<{ parts: readonly string[]; expiresAt: number }>> {
    pending = null;
    const held = await owned(vaultId);
    const signer = held === null ? null : ownerSigner(held.pairing);
    if (held === null || signer === null) return fail('not-paired');
    if (!isAddress(to)) return fail('invalid');
    if (await releaseStillOpen(held)) return fail('release-pending');
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    const nonce = await readVaultNonce(pair, deps.vaultCore, held.config, sleep);
    if (nonce === 'mismatch') return fail('mismatch');
    if (nonce === null) return fail('offline');
    const tx: SafeTxFields = {
      chainId: vaultChainId,
      safe: held.config.safe,
      to,
      value,
      data: '0x',
      operation: 'call',
      nonce,
    };
    const signed = await deps.vaultSigner.signSafeTx({ walletId: signer, tx });
    if (signed.kind !== 'signed') return fail(signingFailure(signed));
    const request = await deps.vault.pairRelease(
      String(vaultChainId),
      safeTxInput(tx),
      signed.signature,
    );
    if (request.status === 'failed') return fail(failReasonOf(request.reason));
    const expiresAtMs = deps.nowMs() + releaseWindowMs;
    pending = { tx, ownerSignature: signed.signature, held, expiresAtMs };
    return ok({ parts: request.parts, expiresAt: Math.floor(expiresAtMs / 1000) });
  }

  async function finishEarlyRelease(parts: readonly string[]): Promise<Outcome<void>> {
    const waiting = pending;
    if (waiting === null) return fail('expired');
    if (deps.nowMs() >= waiting.expiresAtMs) {
      pending = null;
      return fail('expired');
    }
    const answer = await deps.vault.pairReleaseAccept(
      String(vaultChainId),
      safeTxInput(waiting.tx),
      [...parts],
    );
    // A scan that is not the answer leaves the request open for the real one.
    if (answer.status === 'failed') return fail(failReasonOf(answer.reason));
    const { config } = waiting.held;
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    const nonce = await readSafeNonce(pair, config.safe);
    if (nonce === null) return fail('offline');
    if (nonce !== waiting.tx.nonce) {
      pending = null;
      return fail('expired');
    }
    const call = deps.vaultCore.execCall(
      waiting.tx,
      [config.owner, config.guardian],
      [
        { signer: config.owner, signature: waiting.ownerSignature },
        { signer: config.guardian, signature: `0x${answer.signature}` },
      ],
    );
    const signer = ownerSigner(waiting.held.pairing);
    if (call === null || signer === null) {
      pending = null;
      return fail('invalid');
    }
    pending = null;
    const sent = await sendCall(opDeps(), {
      chain: vaultChain(),
      from: config.owner,
      walletId: signer,
      call,
    });
    if (sent.kind === 'sent') {
      sentReleases.set(config.safe.toLowerCase(), { hash: sent.hash, nonce: waiting.tx.nonce });
    }
    const settled = await settle(sent, true);
    return settled.ok ? ok(undefined) : fail(settled.reason);
  }

  async function topUpEnds(target: TopUpTarget): Promise<{
    held: Held;
    from: Address;
    signer: NonNullable<ReturnType<typeof ownerSigner>>;
    to: Address;
  } | null> {
    const guardianSide =
      target.kind === 'guardian' && (await heldVault(deps, target.vaultId, 'guardian')) !== null;
    const held = await heldVault(deps, target.vaultId, guardianSide ? 'guardian' : 'owner');
    if (held === null) return null;
    if (guardianSide) {
      const account = await pickWalletAccount(deps, 'payer' in target ? target.payer : undefined);
      if (account === null) return null;
      return {
        held,
        from: account.address,
        signer: account.walletId,
        to: held.config.guardian,
      };
    }
    const signer = ownerSigner(held.pairing);
    if (signer === null) return null;
    return {
      held,
      from: held.config.owner,
      signer,
      to: target.kind === 'guardian' ? held.config.guardian : held.config.safe,
    };
  }

  async function topUpPlan(target: TopUpTarget): Promise<Outcome<TopUpPlan>> {
    const ends = await topUpEnds(target);
    if (ends === null) return fail('not-paired');
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    const [fees, have, there] = await Promise.all([
      readFees(pair),
      readBalance(pair, ends.from),
      readBalance(pair, ends.held.config.guardian),
    ]);
    if (
      fees.kind === 'unavailable' ||
      have.kind === 'unavailable' ||
      there.kind === 'unavailable'
    ) {
      return fail('offline');
    }
    const maxFee = feeCap(fees.value.baseFee, fees.value.priorityFee);
    const guardianBalance = there.value;
    const isGuardianSide = ends.from.toLowerCase() !== ends.held.config.owner.toLowerCase();
    if (target.kind === 'vault') {
      const room = vaultDepositGas * maxFee;
      const sendable = have.value > room ? have.value - room : 0n;
      return ok({ have: have.value, need: sendable, cap: sendable, leftover: 0n });
    }
    const floor = deps.vaultCore.guardianGasFloor(vaultChainId, maxFee);
    if (floor === null) return fail('unavailable');
    const plan = deps.vaultCore.plan({
      chainId: vaultChainId,
      owner: ends.held.config.owner,
      guardian: ends.held.config.guardian,
      cooldownHours: 48,
      salt: deps.randomSalt(),
    });
    const oneStop = floor / 3n;
    const short = floor > guardianBalance ? floor - guardianBalance : 0n;
    return ok({
      have: have.value,
      need: short > oneStop ? short : oneStop,
      cap: plan.ok ? plan.gasReserve : floor,
      leftover: isGuardianSide ? guardianBalance : 0n,
    });
  }

  async function topUp(target: TopUpTarget, value: bigint): Promise<Outcome<void>> {
    const ends = await topUpEnds(target);
    if (ends === null) return fail('not-paired');
    const chain = vaultChain();
    const sent =
      target.kind === 'guardian'
        ? await sendTopUp(opDeps(), {
            chain,
            from: ends.from,
            walletId: ends.signer,
            guardian: ends.to,
            amount: value,
          })
        : await sendCall(opDeps(), {
            chain,
            from: ends.from,
            walletId: ends.signer,
            call: { to: ends.to, value, data: '0x' },
          });
    const settled = await settle(sent);
    return settled.ok ? ok(undefined) : fail(settled.reason);
  }

  return {
    prerequisites,
    createVault,
    continueSetup,
    executeQueued,
    quoteWithdraw,
    startWithdraw,
    startEarlyRelease,
    finishEarlyRelease,
    topUpPlan,
    topUp,
  };
}
