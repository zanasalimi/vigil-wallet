// The part of the signing flow that dapp requests reach. The native signer and the signing
// sheets implement it; this module only describes what a caller may ask and what comes back.
// The transaction summary is built by the Rust core from the exact bytes it signs, so nothing
// here carries a summary and callers never build one.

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

export type SigningOutcome =
  /** `result` is the transaction hash after broadcast, or the 0x-prefixed signature. */
  | { status: 'signed'; result: string }
  | { status: 'rejected' }
  /** The core or the policy refused before the user was asked, for a reason the sheet showed. */
  | { status: 'refused' };

export interface SendTransactionInput {
  requester: DappRequester;
  /** The session account the request must be signed by. */
  account: string;
  chainId: number;
  /** The object exactly as the dapp sent it, for the core to decode. Untrusted. */
  transaction: Readonly<Record<string, unknown>>;
  /**
   * Aborted when the session the request came from is flagged or ended. The service checks it
   * before it asks for a signature and again before it returns one or broadcasts.
   */
  signal?: AbortSignal;
}

export interface SignPersonalMessageInput {
  requester: DappRequester;
  account: string;
  chainId: number;
  /** Lowercase hex without prefix. The core decides whether it is readable text. */
  messageHex: string;
  /**
   * Aborted when the session the request came from is flagged or ended. The service checks it
   * before it asks for a signature and again before it returns one or broadcasts.
   */
  signal?: AbortSignal;
}

export interface SignTypedDataInput {
  requester: DappRequester;
  account: string;
  chainId: number;
  /** The EIP-712 JSON exactly as the dapp sent it. Untrusted; the core parses it strictly. */
  json: string;
  /**
   * Aborted when the session the request came from is flagged or ended. The service checks it
   * before it asks for a signature and again before it returns one or broadcasts.
   */
  signal?: AbortSignal;
}

export interface SigningService {
  /** Resolves after the user decided and, when approved, after broadcast. */
  sendTransaction(input: SendTransactionInput): Promise<SigningOutcome>;
  signPersonalMessage(input: SignPersonalMessageInput): Promise<SigningOutcome>;
  signTypedData(input: SignTypedDataInput): Promise<SigningOutcome>;
}
