import * as core from '@vigil/core-ffi';
import { hexToBytes, toHex, type Hex } from 'viem';

/**
 * The core rewrites the amount of a broad approve; JavaScript never edits calldata. A
 * refusal, for any reason, is null so the request is declined rather than sent as it was.
 */
export function coreLimitApproval(
  unsignedTransaction: Hex,
  amount: bigint,
  decimals: number | null,
): Hex | null {
  try {
    const bytes = new Uint8Array(hexToBytes(unsignedTransaction));
    return toHex(
      new Uint8Array(core.limitApproval(bytes.buffer, amount.toString(), decimals ?? undefined)),
    );
  } catch {
    return null;
  }
}

/** The core's line between an amount and everything, the same one the server's risk rules use. */
export function coreIsBroadGrant(
  chainId: number,
  token: string,
  amount: bigint,
  decimals: number | null,
): boolean {
  try {
    return core.isBroadGrant(BigInt(chainId), token, amount.toString(), decimals ?? undefined);
  } catch {
    // Offering the limit card on a guess only adds a step; skipping it would hide the choice.
    return true;
  }
}
