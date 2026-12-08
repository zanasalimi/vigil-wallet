import { ResponseBinding, VerifyError, type verifySignedResponse } from '@vigil/core-ffi';

import type { DevFixture } from '../../modules/signer';

export type Verify = (...args: Parameters<typeof verifySignedResponse>) => unknown;

export type Outcome = { kind: 'accepted' } | { kind: 'rejected'; reason: string };

export interface Check {
  name: string;
  outcome: Outcome;
}

function hexToBytes(hex: string): ArrayBuffer | null {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  bytes.forEach((_, index) => {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  });
  return bytes.buffer;
}

function bindingOf(
  fixture: DevFixture,
): InstanceType<(typeof ResponseBinding)['ChainIndependent' | 'Chain']> {
  if (fixture.chainId === null || fixture.minBlock === null) {
    return new ResponseBinding.ChainIndependent();
  }
  return new ResponseBinding.Chain({
    chainId: BigInt(fixture.chainId),
    minBlock: BigInt(fixture.minBlock),
  });
}

function reasonOf(error: unknown): string {
  // Anything other than a typed verifier error is a failure of the call itself, and still
  // means the response was not accepted.
  return VerifyError.instanceOf(error) ? error.tag : 'Internal';
}

/** Verifies each fixture through the Rust core and records whether it was accepted. */
export function runChecks(fixtures: readonly DevFixture[], verify: Verify): Check[] {
  return fixtures.map((fixture) => {
    const requestHash = hexToBytes(fixture.requestHash);
    if (requestHash === null) {
      return { name: fixture.name, outcome: { kind: 'rejected', reason: 'Malformed' } };
    }
    const envelope = new TextEncoder().encode(fixture.envelope);
    try {
      verify(envelope.buffer, requestHash, bindingOf(fixture), undefined);
      return { name: fixture.name, outcome: { kind: 'accepted' } };
    } catch (error: unknown) {
      return { name: fixture.name, outcome: { kind: 'rejected', reason: reasonOf(error) } };
    }
  });
}
