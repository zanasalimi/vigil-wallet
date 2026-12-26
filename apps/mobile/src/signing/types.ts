// The part of the signing flow that dapp requests reach. The native signer and the signing
// sheets implement it; this module only describes what a caller may ask and what comes back.
// The transaction summary is built by the Rust core from the exact bytes it signs, so nothing
// here carries a summary and callers never build one.

import type { WalletId } from '../../modules/signer';

export interface DappRequester {
  kind: 'dapp';
  /** Lowercase host, IDNs as A-labels. */
  domain: string;
  /**
   * Verify confirmed the dapp's origin. When false the domain is only what the dapp claimed,
   * and the signing sheet must label it as unconfirmed.
   */
  verified: boolean;
}

/**
 * Why nothing was signed, when no sheet said so. Absent when the native sheet already showed
 * the block, or the app locked, which is announced when it unlocks.
 */
export type RefusedReason =
  | 'request_invalid'
  | 'network_unreachable'
  | 'sources_disagree'
  | 'would_fail'
  | 'limit_failed'
  | 'signing_unavailable'
  | 'send_failed';

export type SigningOutcome =
  /** `result` is the transaction hash after broadcast, or the 0x-prefixed signature. */
  | { status: 'signed'; result: string }
  | { status: 'rejected' }
  /** The core or the policy refused before the user was asked, for a reason the sheet showed. */
  | { status: 'refused'; reason?: RefusedReason };

/**
 * What happened to an ERC-20 approval a dapp asked for, for the Activity list. A grant is noted
 * once the network has accepted it; a block is noted when the core refused it, so no gas was spent.
 */
export interface ApprovalNote {
  outcome: 'granted' | 'blocked';
  chainId: number;
  token: string;
  spender: string;
  amount: bigint;
  /** The token's symbol when the app lists it, else null. */
  symbol: string | null;
  decimals: number | null;
  /** False when the amount is the broad grant the core warns about. */
  limited: boolean;
  /** The transaction hash of a grant; null for a block. */
  hash: string | null;
}

/** Lets the person ask for the read before the sheet to be run again; nothing is signed or sent. */
export interface ReadRetry {
  /** Calls `listener` each time they ask; returns a function that stops listening. */
  subscribe(listener: () => void): () => void;
}

export interface SendTransactionInput {
  requester: DappRequester;
  /** The session account the request must be signed by. */
  account: string;
  /** The wallet the request is bound to. The service signs with it only if it still holds `account`. */
  walletId?: WalletId;
  chainId: number;
  /** The object exactly as the dapp sent it, for the core to decode. Untrusted. */
  transaction: Readonly<Record<string, unknown>>;
  /** Re-runs the chain read that comes before the sheet. Never reaches a signature. */
  retry?: ReadRetry;
  /**
   * Unix milliseconds after which the request is no longer waited for. No sheet opens past it,
   * and the chain read is not repeated when too little time is left.
   */
  answerByMs?: number;
  /**
   * Aborted when the session the request came from is flagged or ended. The service checks it
   * before it asks for a signature and again before it returns one or broadcasts.
   */
  signal?: AbortSignal;
  /**
   * Called once, just before the first thing that asks the user for anything. Until then the
   * caller may give up on a request that is stuck reading the network.
   */
  onSheet?: () => void;
  /** Told once about an approval that was granted or blocked. */
  onApproval?: (note: ApprovalNote) => void;
}

export interface SignPersonalMessageInput {
  requester: DappRequester;
  account: string;
  /** The wallet the request is bound to. The service signs with it only if it still holds `account`. */
  walletId?: WalletId;
  chainId: number;
  /** Lowercase hex without prefix. The core decides whether it is readable text. */
  messageHex: string;
  /**
   * Aborted when the session the request came from is flagged or ended. The service checks it
   * before it asks for a signature and again before it returns one or broadcasts.
   */
  signal?: AbortSignal;
  /**
   * Called once, just before the first thing that asks the user for anything. Until then the
   * caller may give up on a request that is stuck reading the network.
   */
  onSheet?: () => void;
}

export interface SignTypedDataInput {
  requester: DappRequester;
  account: string;
  /** The wallet the request is bound to. The service signs with it only if it still holds `account`. */
  walletId?: WalletId;
  chainId: number;
  /** The EIP-712 JSON exactly as the dapp sent it. Untrusted; the core parses it strictly. */
  json: string;
  /**
   * Aborted when the session the request came from is flagged or ended. The service checks it
   * before it asks for a signature and again before it returns one or broadcasts.
   */
  signal?: AbortSignal;
  /**
   * Called once, just before the first thing that asks the user for anything. Until then the
   * caller may give up on a request that is stuck reading the network.
   */
  onSheet?: () => void;
}

export interface SigningService {
  /** Resolves after the user decided and, when approved, after broadcast. */
  sendTransaction(input: SendTransactionInput): Promise<SigningOutcome>;
  signPersonalMessage(input: SignPersonalMessageInput): Promise<SigningOutcome>;
  signTypedData(input: SignTypedDataInput): Promise<SigningOutcome>;
}
