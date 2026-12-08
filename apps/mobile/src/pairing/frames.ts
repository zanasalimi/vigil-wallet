import * as core from '@vigil/core-ffi';
import { hexToBytes, isHex } from 'viem';

import type { PlanFrameInput } from './controller';

const saltBytes = 32;

/** The frames that carry the vault's parameters to the guardian, as the core encodes them. */
export function encodePlan(input: PlanFrameInput): string[] | null {
  if (!isHex(input.salt)) return null;
  const salt = hexToBytes(input.salt);
  if (salt.length !== saltBytes) return null;
  try {
    return core.frameEncode(
      new core.Frame.VaultPlan({
        params: {
          chainId: BigInt(input.chainId),
          owner: input.owner,
          guardian: input.guardian,
          cooldownSecs: input.cooldownSecs,
          salt: salt.slice().buffer,
        },
      }),
    );
  } catch {
    return null;
  }
}
