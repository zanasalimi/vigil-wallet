import * as core from '@vigil/core-ffi';

import { protectionFrom, type CoreFunctions } from './protection';
import type { Protection } from './signedRequest';

// The one place the app names the core's request functions. Typing the namespace against
// `CoreFunctions` means a bindings build that exports them with another shape fails to compile.
const surface: Pick<CoreFunctions, 'canonicalRequest' | 'solvePow'> & Record<string, unknown> =
  core;

/** Request protection and response verification backed by the Rust core. */
export function nativeProtection(): Protection {
  return protectionFrom({
    ...(surface.canonicalRequest === undefined
      ? {}
      : { canonicalRequest: surface.canonicalRequest }),
    ...(surface.solvePow === undefined ? {} : { solvePow: surface.solvePow }),
    verifySignedResponse: (envelope, requestHash, binding, chainTime) =>
      core.verifySignedResponse(
        envelope,
        requestHash,
        binding.kind === 'chain'
          ? new core.ResponseBinding.Chain({
              chainId: binding.chainId,
              minBlock: binding.minBlock,
            })
          : new core.ResponseBinding.ChainIndependent(),
        chainTime,
      ),
  });
}
