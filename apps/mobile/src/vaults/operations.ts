import type { Address, Hex } from 'viem';

import type { VerdictInput, VerdictResult } from '../api/simulate';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readBalance } from '../rpc/crossCheck';
import { settled } from '../rpc/settled';
import { broadcastTransaction, type BroadcastFailure } from '../send/broadcast';
import { prepareCall } from '../send/prepare';
import type { Call } from '../send/transaction';
import {
  transactionRiskVerdicts,
  type RiskLookup,
  type SubjectLookup,
} from '../signing/riskVerdicts';
import type { WalletId, TransactionSigner } from '../signing/signer';
import type { VaultCore } from './core';
import type { ItemFields, VaultConfig } from './types';

export interface OperationDeps {
  access: ChainAccess;
  vaultCore: VaultCore;
  signer: TransactionSigner;
  /** Asks the backend to simulate the call. Without a verdict the core holds the sheet. */
  verdict?: (query: VerdictInput) => Promise<VerdictResult>;
  risk?: RiskLookup;
  riskSubjects?: SubjectLookup;
  /** Pause before reading again; a real timer unless a test replaces it. */
  sleep?: (ms: number) => Promise<void>;
}

type SendDeps = Pick<
  OperationDeps,
  'access' | 'signer' | 'verdict' | 'risk' | 'riskSubjects' | 'sleep'
>;

export type VaultOperation =
  | { kind: 'queue'; item: ItemFields }
  | { kind: 'execute'; item: ItemFields }
  | { kind: 'clear-expired' };

export type OperationResult =
  /** `itemHash` is set for a queued item so the screen can mark it as sent from this phone. */
  | { kind: 'sent'; hash: Hex; itemHash: Hex | null }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' }
  | { kind: 'unreachable' }
  /** The estimate failed, so the chain would reject it; nothing was signed. */
  | { kind: 'would-fail'; reason: string | null }
  | { kind: 'short-of-fee'; shortfall: bigint }
  | { kind: 'broadcast-failed'; reason: BroadcastFailure };

interface SendInput {
  chain: SupportedChain;
  from: Address;
  walletId: WalletId;
  call: Call;
  plainRecipient: boolean;
}

const timer = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function send(deps: SendDeps, input: SendInput): Promise<OperationResult> {
  const pair = deps.access.signingPair(input.chain);
  if (pair === null) return { kind: 'unreachable' };
  // Everything up to the sheet only reads, so it is safe to read again after a node turns it away.
  const sleep = deps.sleep ?? timer;
  const prepared = await settled(sleep, async () => {
    const result = await prepareCall(deps.access, {
      chain: input.chain,
      from: input.from,
      call: input.call,
      nativeToPlainAddress: input.plainRecipient,
      assets: [],
      cautions: [],
    });
    return !result.ok && result.reason.kind === 'unreachable' ? null : result;
  });
  if (prepared === null) return { kind: 'unreachable' };
  if (!prepared.ok) {
    return prepared.reason.kind === 'would-fail'
      ? { kind: 'would-fail', reason: prepared.reason.reason }
      : { kind: 'unreachable' };
  }
  const balance = await settled(sleep, async () => {
    const read = await readBalance(pair, input.from);
    return read.kind === 'unavailable' || read.kind === 'single' ? null : read;
  });
  if (balance === null) return { kind: 'unreachable' };
  const needed = prepared.prepared.maxTotalFee + input.call.value;
  if (balance.value < needed) return { kind: 'short-of-fee', shortfall: needed - balance.value };

  // A missing verdict is not an error: the core then asks the user for a hold instead.
  const query = {
    chainId: input.chain.id,
    from: input.from,
    unsignedTransaction: prepared.prepared.unsignedTransaction,
    headBlock: prepared.prepared.headBlock ?? null,
  };
  const [verdict, riskVerdicts] = await Promise.all([
    deps.verdict?.(query).catch(() => null),
    transactionRiskVerdicts(deps, query),
  ]);
  const outcome = await deps.signer.requestSignature({
    ...prepared.prepared.request,
    walletId: input.walletId,
    verdicts: [...(verdict?.ok === true ? [verdict.verdict] : []), ...riskVerdicts],
  });
  if (outcome.kind !== 'signed') return outcome;
  const sent = await broadcastTransaction(deps.access, input.chain, outcome.rawTransaction);
  return sent.ok
    ? { kind: 'sent', hash: sent.hash, itemHash: null }
    : { kind: 'broadcast-failed', reason: sent.reason };
}

/**
 * Queues, runs or clears a withdrawal. The calldata comes only from the core; this adds the
 * nonce and fees and sends what the native sheet returns signed.
 */
export async function sendVaultOperation(
  deps: OperationDeps,
  input: {
    chain: SupportedChain;
    config: VaultConfig;
    walletId: WalletId;
    operation: VaultOperation;
  },
): Promise<OperationResult> {
  const { operation, config } = input;
  const built =
    operation.kind === 'queue'
      ? deps.vaultCore.queueCall(config, operation.item)
      : operation.kind === 'execute'
        ? deps.vaultCore.executeCall(config, operation.item)
        : deps.vaultCore.skipExpiredCall(config);
  if (built === null) return { kind: 'unavailable' };

  const result = await send(deps, {
    chain: input.chain,
    from: config.owner,
    walletId: input.walletId,
    call: built,
    plainRecipient: false,
  });
  if (result.kind !== 'sent' || operation.kind !== 'queue') return result;
  return { ...result, itemHash: deps.vaultCore.itemHash(operation.item) };
}

/**
 * The guardian's stop. The call comes from the core's `cancelCall`; this adds the nonce and
 * fees and sends what the native sheet returns signed, from the guardian's own account.
 */
export function sendGuardianCancel(
  deps: SendDeps,
  input: { chain: SupportedChain; from: Address; walletId: WalletId; call: Call },
): Promise<OperationResult> {
  return sendCall(deps, input);
}

/**
 * Sends a call the core built, from one of this phone's accounts. The nonce and fees are read
 * from the chain and the native sheet shows the call before it is signed.
 */
export function sendCall(
  deps: SendDeps,
  input: { chain: SupportedChain; from: Address; walletId: WalletId; call: Call },
): Promise<OperationResult> {
  return send(deps, { ...input, plainRecipient: false });
}

/** Sends native coin from the owner account to the guardian so it can keep cancelling. */
export function sendTopUp(
  deps: SendDeps,
  input: {
    chain: SupportedChain;
    from: Address;
    walletId: WalletId;
    guardian: Address;
    amount: bigint;
  },
): Promise<OperationResult> {
  return send(deps, {
    chain: input.chain,
    from: input.from,
    walletId: input.walletId,
    call: { to: input.guardian, value: input.amount, data: '0x' },
    plainRecipient: true,
  });
}
