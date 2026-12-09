import * as core from '@vigil/core-ffi';
import { getAddress, toHex, type Address, type Hex } from 'viem';

import { permit2 } from './confirm';
import type { ApprovalRecord } from './types';

export interface RevokeCallData {
  to: Address;
  data: Hex;
}

export interface RevokeBuilder {
  /** The call that removes one grant, built by the core. Null if the core refuses the target. */
  build(record: ApprovalRecord): RevokeCallData | null;
  /**
   * For a Permit2 grant, the call that also ends the permits already signed for it, given the
   * nonce Permit2 reports. Null for any other standard, and when the core refuses.
   */
  invalidatePermits(record: ApprovalRecord, currentNonce: bigint): RevokeCallData | null;
}

/**
 * JavaScript never assembles revoke calldata. The core builds one of four exact forms, and a
 * target it does not recognise is an error here, so a hostile row cannot reach the signer
 * as anything else.
 */
export function coreRevokeBuilder(): RevokeBuilder {
  return {
    build(record) {
      const target = (() => {
        switch (record.standard) {
          case 'erc20':
            return core.RevokeTarget.Erc20.new({ token: record.token, spender: record.spender });
          case 'erc721':
            return record.tokenId === null
              ? null
              : core.RevokeTarget.Erc721Token.new({
                  token: record.token,
                  tokenId: record.tokenId.toString(),
                });
          case 'erc721_all':
          case 'erc1155_all':
            return core.RevokeTarget.OperatorAll.new({
              token: record.token,
              operator: record.spender,
            });
          case 'permit2':
            return core.RevokeTarget.Permit2.new({
              permit2,
              token: record.token,
              spender: record.spender,
            });
        }
      })();
      if (target === null) return null;
      try {
        const call = core.revokeCall(target);
        return { to: getAddress(call.to), data: toHex(new Uint8Array(call.data)) };
      } catch {
        return null;
      }
    },
    invalidatePermits(record, currentNonce) {
      if (record.standard !== 'permit2') return null;
      try {
        const call = core.permit2InvalidateCall(
          permit2,
          record.token,
          record.spender,
          currentNonce.toString(),
        );
        return { to: getAddress(call.to), data: toHex(new Uint8Array(call.data)) };
      } catch {
        return null;
      }
    },
  };
}
