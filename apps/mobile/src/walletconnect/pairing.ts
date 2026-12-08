import { checkPairingUri } from '@vigil/core-ffi';

/**
 * Whether a pairing link may reach the WalletConnect client. The Rust parser decides: a
 * link it rejects for any reason (wrong version, bad key, expired, internal error) never
 * leaves this function as usable. The caller passes the original string on, so the pairing
 * key stays out of anything JavaScript stores or shows.
 */
export function checkPairing(uri: string): { ok: boolean } {
  try {
    checkPairingUri(uri);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
