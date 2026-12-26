import type { Address, Hex } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess, ReaderPair } from '../rpc/access';
import { readBalance, readFees, readNonce } from '../rpc/crossCheck';
import { refusedByChain, revertReason } from '../rpc/refusal';
import { settled, timerSleep, type Sleep } from '../rpc/settled';
import type { ClientCaution, SigningAsset, TransactionRequest } from '../signing/signer';
import { blockGasLimitFallback } from '../signing/head';
import {
  bufferL1Fee,
  gasLimitFor,
  maxFeePerGas as computeMaxFee,
  maxTotalFee,
  type FeePair,
} from './fees';
import { highPriorityFees } from './priorityFee';
import { buildUnsignedTransaction, transferCall, type Call } from './transaction';

export type SendAsset =
  | { kind: 'native' }
  | { kind: 'token'; address: Address; symbol: string; decimals: number; listed: boolean };

export interface SendDraft {
  chain: SupportedChain;
  from: Address;
  recipient: Address;
  asset: SendAsset;
  amount: bigint;
  /** The recipient has no code, so a native send needs the fixed 21,000 gas. */
  recipientIsPlainAddress: boolean;
  cautions: readonly ClientCaution[];
}

export interface PreparedSend {
  nonce: number;
  /** Newest block the fee sources agreed on, when they reported it. */
  headBlock?: bigint;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  l1FeeBuffer: bigint;
  /** Largest total fee in wei: gas times max fee plus the buffered layer-one fee. */
  maxTotalFee: bigint;
  unsignedTransaction: Hex;
  cautions: readonly ClientCaution[];
  /** What the native sheet needs besides the signer, which the caller adds. */
  request: Omit<TransactionRequest, 'walletId'>;
}

export type PrepareFailure =
  | { kind: 'unreachable' }
  | { kind: 'sources-disagree' }
  | { kind: 'would-fail'; reason: string | null };

export type PrepareResult =
  { ok: true; prepared: PreparedSend } | { ok: false; reason: PrepareFailure };

function assetOf(asset: SendAsset): SigningAsset[] {
  return asset.kind === 'token'
    ? [
        {
          token: asset.address,
          symbol: asset.symbol,
          decimals: asset.decimals,
          listed: asset.listed,
        },
      ]
    : [];
}

/** A call to prepare, whoever asked for it: a send from the wallet or a request from a dapp. */
export interface CallDraft {
  chain: SupportedChain;
  from: Address;
  call: Call;
  /** A native send to an address with no code, which needs only the fixed 21,000 gas. */
  nativeToPlainAddress: boolean;
  assets: readonly SigningAsset[];
  cautions: readonly ClientCaution[];
  /** `high` prices the tip from recent blocks, for a revoke that must land quickly. */
  priority?: 'high';
}

export function prepareSend(
  access: ChainAccess,
  draft: SendDraft,
  sleep?: Sleep,
): Promise<PrepareResult> {
  const call: CallDraft = {
    chain: draft.chain,
    from: draft.from,
    call: transferCall({
      recipient: draft.recipient,
      amount: draft.amount,
      token: draft.asset.kind === 'token' ? draft.asset.address : null,
    }),
    nativeToPlainAddress: draft.asset.kind === 'native' && draft.recipientIsPlainAddress,
    assets: assetOf(draft.asset),
    cautions: draft.cautions,
  };
  return prepareCallSettled(access, call, sleep);
}

/** A failure that another look can clear: a node turning reads away, or one lagging the other. */
export function worthAnotherLook(result: PrepareResult): boolean {
  return (
    !result.ok &&
    (result.reason.kind === 'unreachable' || result.reason.kind === 'sources-disagree')
  );
}

/**
 * `prepareCall`, read again while the chain cannot be read. It only reads, so it is safe to
 * repeat before anything is signed. A refusal by the chain is an answer and is returned at once.
 */
export async function prepareCallSettled(
  access: ChainAccess,
  draft: CallDraft,
  sleep: Sleep = timerSleep,
): Promise<PrepareResult> {
  let last: PrepareResult = { ok: false, reason: { kind: 'unreachable' } };
  const answered = await settled(sleep, async () => {
    last = await prepareCall(access, draft);
    return worthAnotherLook(last) ? null : last;
  });
  return answered ?? last;
}

/** The balance a send is checked against, from two sources; null when it stays unreadable. */
export function readSendBalance(
  pair: ReaderPair,
  address: Address,
  sleep: Sleep = timerSleep,
): Promise<bigint | null> {
  return settled(sleep, async () => {
    const read = await readBalance(pair, address);
    return read.kind === 'unavailable' || read.kind === 'single' ? null : read.value;
  });
}

/**
 * Everything a transaction needs from the chain, read fresh from two sources: nonce
 * (pending), fees and gas. Vigil sets the fees itself and the user never edits them.
 */
export async function prepareCall(access: ChainAccess, draft: CallDraft): Promise<PrepareResult> {
  const unreachable: PrepareResult = { ok: false, reason: { kind: 'unreachable' } };
  const pair = access.signingPair(draft.chain);
  if (pair === null) return unreachable;

  const [nonce, fees] = await Promise.all([readNonce(pair, draft.from), readFees(pair)]);
  if (nonce.kind === 'sources-disagree') {
    return { ok: false, reason: { kind: 'sources-disagree' } };
  }
  if (nonce.kind === 'unavailable') return unreachable;
  if (fees.kind === 'unavailable' || fees.kind === 'single') return unreachable;

  const cautions = new Set<ClientCaution>(draft.cautions);
  if (fees.kind === 'disagree') cautions.add('sources_disagree');

  let feePair: FeePair = {
    maxFeePerGas: computeMaxFee(fees.value.baseFee, fees.value.priorityFee),
    maxPriorityFeePerGas: fees.value.priorityFee,
  };
  if (draft.priority === 'high') {
    const high = await highPriorityFees(pair, draft.chain);
    if (high === null) return unreachable;
    feePair = high;
  }
  const { call } = draft;

  let estimate: bigint;
  try {
    estimate = await pair[0].estimateGas({ from: draft.from, ...call });
  } catch (error) {
    // Only the node's own verdict on the call is a refusal; a timeout or a limit is not.
    if (!refusedByChain(error)) return unreachable;
    return { ok: false, reason: { kind: 'would-fail', reason: revertReason(error) } };
  }
  const gasLimit = gasLimitFor({ nativeToPlainAddress: draft.nativeToPlainAddress, estimate });

  const unsigned = buildUnsignedTransaction({
    chainId: draft.chain.id,
    nonce: nonce.value,
    call,
    gas: gasLimit,
    fees: feePair,
  });

  let l1Fee: bigint | null = null;
  if (draft.chain.feeModel === 'op-stack') {
    try {
      l1Fee = await pair[0].l1Fee(unsigned);
    } catch {
      return unreachable;
    }
  }
  const l1FeeBuffer = l1Fee === null ? 0n : bufferL1Fee(l1Fee);

  return {
    ok: true,
    prepared: {
      nonce: nonce.value,
      ...(fees.blockNumber === undefined ? {} : { headBlock: fees.blockNumber }),
      gasLimit,
      ...feePair,
      l1FeeBuffer,
      maxTotalFee: maxTotalFee({ gasLimit, maxFeePerGas: feePair.maxFeePerGas, l1FeeBuffer }),
      unsignedTransaction: unsigned,
      cautions: [...cautions],
      request: {
        chainId: draft.chain.id,
        unsignedTransaction: unsigned,
        assets: draft.assets,
        head: {
          baseFeePerGas: fees.value.baseFee,
          gasLimit: blockGasLimitFallback,
          timestamp: fees.value.headTimestamp,
        },
        l1FeeEstimate: l1Fee,
        cautions: [...cautions],
      },
    },
  };
}
