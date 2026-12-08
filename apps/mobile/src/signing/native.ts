import { bytesToHex, parseTransaction, type Address, type Hex } from 'viem';

import type {
  IntentInput,
  SignContextInput,
  SignRequestInput,
  SignResult,
  VerdictInput,
} from '../../modules/signer';
import type {
  ClientCaution,
  Requester,
  SignerAccount,
  SignerRef,
  SigningAsset,
  SigningVerdict,
  SigningOutcome,
  TransactionRequest,
  TransactionSigner,
} from './signer';

export interface NativeSigningDeps {
  address(index: number): Promise<string>;
  isUnlocked(): boolean;
  sign(
    request: SignRequestInput,
    verdicts: VerdictInput[],
    context: SignContextInput,
  ): Promise<SignResult>;
}

export interface MessageRequest {
  signer: SignerRef;
  chainId: number;
  /** Lowercase hex without prefix. The core decides whether it is readable text. */
  messageHex: string;
  requester: Requester;
  /** The newest block the app read, so the core judges expiry by the chain's clock. */
  head?: TransactionRequest['head'];
}

export interface TypedDataRequest {
  signer: SignerRef;
  chainId: number;
  /** The EIP-712 JSON exactly as the dapp sent it. The core hashes these bytes. */
  json: string;
  requester: Requester;
  /** Tokens the app knows, so the core can check the contract the data is addressed to. */
  assets: readonly SigningAsset[];
  intent?: IntentInput;
  cautions?: readonly ClientCaution[];
  verdicts?: readonly SigningVerdict[];
  head?: TransactionRequest['head'];
}

export type MessageOutcome =
  | { kind: 'signed'; signature: Hex }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' };

export interface NativeSigning extends TransactionSigner {
  signMessage(request: MessageRequest): Promise<MessageOutcome>;
  signTypedData(request: TypedDataRequest): Promise<MessageOutcome>;
}

const signatureHexLength = 130;

function messageOutcome(result: SignResult | 'locked' | 'unavailable'): MessageOutcome {
  if (result === 'locked') return { kind: 'locked' };
  if (result === 'unavailable') return { kind: 'unavailable' };
  switch (result.status) {
    case 'signed':
      return result.signature.length === signatureHexLength && hexBody.test(result.signature)
        ? { kind: 'signed', signature: `0x${result.signature}` }
        : { kind: 'unavailable' };
    case 'rejected':
      return { kind: 'cancelled' };
    case 'blocked':
      return { kind: 'blocked', reasons: result.reasons };
    case 'stale':
    case 'error':
      return { kind: 'unavailable' };
  }
}
const hexBody = /^(?:[0-9a-f]{2})+$/;

function sameTransaction(shown: Hex, signed: Hex): boolean {
  try {
    const wanted = parseTransaction(shown);
    const got = parseTransaction(signed);
    if (got.type !== 'eip1559' || wanted.type !== 'eip1559') return false;
    if (got.r === undefined || got.s === undefined) return false;
    return (
      got.chainId === wanted.chainId &&
      got.nonce === wanted.nonce &&
      got.to?.toLowerCase() === wanted.to?.toLowerCase() &&
      got.value === wanted.value &&
      got.data?.toLowerCase() === wanted.data?.toLowerCase() &&
      got.gas === wanted.gas &&
      got.maxFeePerGas === wanted.maxFeePerGas &&
      got.maxPriorityFeePerGas === wanted.maxPriorityFeePerGas
    );
  } catch {
    return false;
  }
}

function contextOf(
  requester: Requester,
  request?: Partial<
    Pick<TransactionRequest, 'cautions' | 'assets' | 'head' | 'l1FeeEstimate' | 'intent'>
  >,
): SignContextInput {
  return {
    requester,
    ...(request?.intent === undefined ? {} : { intent: request.intent }),
    clientCautions: [...(request?.cautions ?? [])],
    assets: (request?.assets ?? []).map((asset) => ({
      token: asset.token,
      symbol: asset.symbol,
      decimals: asset.decimals,
      listed: asset.listed,
    })),
    head:
      request?.head === undefined || request.head === null
        ? null
        : {
            baseFeePerGas: request.head.baseFeePerGas.toString(),
            gasLimit: request.head.gasLimit.toString(),
            timestamp: request.head.timestamp.toString(),
          },
    l1FeeEstimate: request?.l1FeeEstimate?.toString() ?? null,
  };
}

/**
 * The production signer. JavaScript hands the native module the bytes and the context; the
 * native sheet shows the summary the Rust core builds from those same bytes and signs. What
 * comes back is checked once more here, so a result that is not the shown transaction is
 * never passed on.
 */
export function createNativeSigning(native: NativeSigningDeps): NativeSigning {
  // A request without a verdict is treated by the core as unsimulated, which only makes
  // signing harder, so callers pass one only when the backend gave one.
  function verdictsOf(list: readonly SigningVerdict[] | undefined): VerdictInput[] {
    return (list ?? []).map((verdict) => ({
      envelope: verdict.envelope,
      requestHash: verdict.requestHash,
      minBlock: verdict.minBlock,
    }));
  }

  async function call(
    request: SignRequestInput,
    verdicts: VerdictInput[],
    context: SignContextInput,
    retriesLeft: number,
  ): Promise<SignResult | 'locked' | 'unavailable'> {
    let result: SignResult;
    try {
      result = await native.sign(request, verdicts, context);
    } catch {
      return native.isUnlocked() ? 'unavailable' : 'locked';
    }
    if (result.status === 'stale') {
      // The sheet rebuilds from the same bytes and asks again; once is enough to cover a
      // verdict or fee that moved while it was open.
      return retriesLeft > 0 ? call(request, verdicts, context, retriesLeft - 1) : 'unavailable';
    }
    return result;
  }

  return {
    async accounts() {
      try {
        const address = (await native.address(0)) as Address;
        const account: SignerAccount = { signer: { kind: 'derived', index: 0 }, address };
        return [account];
      } catch {
        return [];
      }
    },

    async requestSignature(request): Promise<SigningOutcome> {
      const result = await call(
        {
          kind: 'transaction',
          signer: request.signer,
          chainId: String(request.chainId),
          payload: request.unsignedTransaction.slice(2).toLowerCase(),
        },
        verdictsOf(request.verdicts),
        contextOf(request.requester ?? { kind: 'wallet' }, request),
        1,
      );
      if (result === 'locked') return { kind: 'locked' };
      if (result === 'unavailable') return { kind: 'unavailable' };
      switch (result.status) {
        case 'signed': {
          const raw: Hex = `0x${result.signature}`;
          return hexBody.test(result.signature) && sameTransaction(request.unsignedTransaction, raw)
            ? { kind: 'signed', rawTransaction: raw }
            : { kind: 'unavailable' };
        }
        case 'rejected':
          return { kind: 'cancelled' };
        case 'blocked':
          return { kind: 'blocked', reasons: result.reasons };
        case 'stale':
        case 'error':
          return { kind: 'unavailable' };
      }
    },

    async signMessage(request): Promise<MessageOutcome> {
      const result = await call(
        {
          kind: 'personal_message',
          signer: request.signer,
          chainId: String(request.chainId),
          payload: request.messageHex,
        },
        [],
        contextOf(request.requester, { head: request.head ?? null }),
        1,
      );
      return messageOutcome(result);
    },

    async signTypedData(request): Promise<MessageOutcome> {
      const result = await call(
        {
          kind: 'typed_data',
          signer: request.signer,
          chainId: String(request.chainId),
          payload: bytesToHex(new TextEncoder().encode(request.json)).slice(2),
        },
        verdictsOf(request.verdicts),
        contextOf(request.requester, {
          assets: request.assets,
          cautions: request.cautions ?? [],
          head: request.head ?? null,
          l1FeeEstimate: null,
          ...(request.intent === undefined ? {} : { intent: request.intent }),
        }),
        1,
      );
      return messageOutcome(result);
    },
  };
}
