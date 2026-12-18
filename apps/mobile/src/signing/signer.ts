import type { Address, Hex } from 'viem';

import type { IntentInput, WalletId, WalletKind } from '../../modules/signer';

export type { IntentInput, WalletId, WalletKind };

/** Reasons the app itself can raise; the core adds the rest and can only make an outcome stricter. */
export type ClientCaution =
  | 'sources_disagree'
  | 'address_lookalike'
  | 'recipient_name_changed'
  | 'recipient_is_contract'
  | 'recipient_delegated'
  | 'replaces_pending'
  | 'clipboard_mismatch'
  | 'intent_changed'
  | 'implementation_changed'
  | 'spender_is_eoa';

export interface SigningAsset {
  token: Address;
  symbol: string;
  decimals: number;
  /** Only passed along: the core decides from its own token list and ignores this. */
  listed: boolean;
}

/** A signed simulation response, unchanged, for the core to verify. Mirrors `Verdict`. */
export interface SigningVerdict {
  /** Base64 of the envelope exactly as the server returned it. */
  envelope: string;
  /** Lowercase hex of the request hash. */
  requestHash: string;
  /** Decimal u64: the newest head the app saw, minus 64. */
  minBlock: string;
}

/** Who asked for the signature. The native sheet shows a dapp's domain with its request. */
export type Requester =
  | { kind: 'wallet' }
  /** `verified: false` means WalletConnect Verify did not confirm the dapp's domain. */
  | { kind: 'dapp'; domain: string; verified?: boolean };

export interface TransactionRequest {
  /** Defaults to the wallet itself. */
  requester?: Requester;
  walletId: WalletId;
  chainId: number;
  /** The unsigned EIP-1559 transaction as EIP-2718 bytes. The sheet is drawn from these bytes. */
  unsignedTransaction: Hex;
  assets: readonly SigningAsset[];
  head: { baseFeePerGas: bigint; gasLimit: bigint; timestamp: bigint } | null;
  /** Wei, OP-stack layer-one data fee, shown as an estimate. */
  l1FeeEstimate: bigint | null;
  cautions: readonly ClientCaution[];
  /** Zero or one simulation verdict. Without one the core marks the transaction as unchecked. */
  verdicts?: readonly SigningVerdict[];
}

export type SigningOutcome =
  | { kind: 'signed'; rawTransaction: Hex }
  | { kind: 'cancelled' }
  /** The core refused or blocked it; the sheet has already told the user why. */
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  /** No signer module in this build or the module failed before the sheet opened. */
  | { kind: 'unavailable' };

/** A wallet that can sign, as the signer module lists it. */
export interface SignerAccount {
  walletId: WalletId;
  address: Address;
  /** Untrusted text: the user typed it and the core only trimmed it. */
  name: string;
  kind: WalletKind;
  /** An owner pairing already uses this wallet. */
  ownsVault: boolean;
  /** Set for a wallet from the recovery phrase: the index recovering a vault names its owner by. */
  accountIndex: number | null;
}

/**
 * The whole surface the wallet screens use to reach the native signer. Keys, the confirmation
 * sheet and the simulation request live behind it; nothing here ever holds key material.
 */
export interface TransactionSigner {
  accounts(): Promise<readonly SignerAccount[]>;
  /** Opens the native confirmation sheet and resolves when the user has decided. */
  requestSignature(request: TransactionRequest): Promise<SigningOutcome>;
}
