import * as core from '@vigil/core-ffi';
import { getAddress, toHex } from 'viem';

import type { Permit2Query } from './service';

/**
 * The reads a Permit2 permit needs, listed by the core from the exact JSON it will hash.
 * JavaScript only sends them. Null when the core cannot read the request.
 */
export function corePermit2Reads(
  json: string,
  chainId: number,
  owner: string,
): Permit2Query[] | null {
  try {
    const body = new TextEncoder().encode(json);
    return core
      .permit2AllowanceReads(
        body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
        BigInt(chainId),
        owner,
      )
      .map((read) => ({
        token: getAddress(read.token),
        spender: getAddress(read.spender),
        data: toHex(new Uint8Array(read.data)),
      }));
  } catch {
    return null;
  }
}
