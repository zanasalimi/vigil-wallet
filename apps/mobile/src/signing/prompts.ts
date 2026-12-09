import type { Address } from 'viem';

import type { IntentInput } from '../../modules/signer';
import type { IntentAsset } from './intent';
import type { DappRequester } from './types';

export interface IntentQuestion {
  requester: DappRequester;
  subject: 'transaction' | 'typed_data';
  chainId: number;
  /** What the picker offers: the native coin and the tokens the wallet knows. */
  assets: readonly IntentAsset[];
  /** The earlier answer, when the user is changing it after a mismatch. */
  previous: IntentInput | null;
}

export interface LimitQuestion {
  requester: DappRequester;
  chainId: number;
  token: Address;
  spender: Address;
  /** Null when the token is not one the app knows; the card then says "this token". */
  symbol: string | null;
  /** Null when the token's decimals could not be read; the card then refuses an exact amount. */
  decimals: number | null;
  /** The amount from the user's "Approve" answer, to prefill. Never taken from the request. */
  stated: bigint | null;
  /** The holder's balance of the token, the largest exact amount worth offering. */
  balance: bigint | null;
  /** The core's line: an exact amount at or above it would still be a broad grant. */
  isBroad: (amount: bigint) => boolean;
}

export type LimitChoice = { kind: 'exact'; amount: bigint } | { kind: 'unlimited' };

/** The questions Vigil puts to the user before the native sheet opens. */
export interface SigningPrompts {
  /** Null when the user closed the card without answering. */
  askIntent(question: IntentQuestion): Promise<IntentInput | null>;
  /** After a Blocked mismatch: change the answer, or give up. */
  mismatch(request: { requester: DappRequester; intent: IntentInput }): Promise<'change' | 'close'>;
  /** Null when the user closed the card, which rejects the request. */
  limitApproval(question: LimitQuestion): Promise<LimitChoice | null>;
  /** Tells the user a contract changed after the check and nothing was sent. */
  implementationChanged(): Promise<void>;
}
