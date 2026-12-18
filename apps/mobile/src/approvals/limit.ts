import type { Address } from 'viem';

import { recordApproval } from '../store/persona';
import type { RevokeCallData } from './coreRevoke';
import { sendCall, type RevokeDeps, type RevokeInput, type RevokeResult } from './revoke';

export interface LimitBuilder {
  /**
   * The call that sets one ERC-20 allowance to `amount`, built by the core, so JavaScript never
   * assembles calldata. Null if the core refuses the target or the amount.
   */
  build(
    chainId: number,
    record: RevokeInput['record'],
    amount: bigint,
    decimals: number | null,
  ): RevokeCallData | null;
}

export interface LimitInput extends RevokeInput {
  /** Base units, as a whole number. */
  amount: bigint;
  decimals: number | null;
}

export type LimitDeps = RevokeDeps & { limit: LimitBuilder };

/**
 * Cuts an unlimited ERC-20 approval down to an amount the user chose. It goes through the same
 * path as a revoke: the core builds the call, the native sheet shows exactly what is signed, and
 * nothing is broadcast unless the sheet returns it signed.
 */
export async function executeLimit(deps: LimitDeps, input: LimitInput): Promise<RevokeResult> {
  // A zero amount is a revoke, which has its own path and its own wording.
  if (input.amount <= 0n || input.record.standard !== 'erc20') return { kind: 'unavailable' };
  const call = deps.limit.build(input.chain.id, input.record, input.amount, input.decimals);
  if (call === null) return { kind: 'unavailable' };
  const { record } = input;
  const spender: Address = record.spender;
  return sendCall(deps, input, call, record, (hash) => {
    deps.persona.set((data) =>
      recordApproval(data, {
        id: hash,
        outcome: 'granted',
        chainId: input.chain.id,
        from: input.from,
        token: record.token,
        symbol: input.symbol,
        decimals: input.decimals,
        spender,
        amount: input.amount,
        limited: true,
        atMs: deps.nowMs(),
        hash,
        status: 'pending',
        feePaid: null,
      }),
    );
  });
}
