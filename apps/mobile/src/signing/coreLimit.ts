import * as core from '@vigil/core-ffi';
import { hexToBytes, toHex, type Hex } from 'viem';

/**
 * The core rewrites the amount of an unlimited approve; JavaScript never edits calldata. A
 * refusal, for any reason, is null so the request is declined rather than sent as it was.
 */
export function coreLimitApproval(unsignedTransaction: Hex, amount: bigint): Hex | null {
  try {
    const bytes = new Uint8Array(hexToBytes(unsignedTransaction));
    return toHex(new Uint8Array(core.limitApproval(bytes.buffer, amount.toString())));
  } catch {
    return null;
  }
}
