import type { SignedResult } from '../../src/api/signedRequest';

/** A verified reply carrying `text`, as the sender returns it after the core accepted it. */
export function verifiedBody(text: string): SignedResult {
  const body = new TextEncoder().encode(text);
  return { ok: true, body, envelope: new Uint8Array([1]), requestHash: new Uint8Array([2]) };
}
