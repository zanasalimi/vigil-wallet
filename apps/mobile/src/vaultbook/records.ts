import type { BookVault } from '../../modules/signer';
import { type PersonaData } from '../store/persona';
import type { VaultRecord } from '../vaults/types';
import { vaultConfigOf, type HeldVault } from './signerBook';

/**
 * The vault as the chain readers take it. The book is the truth about which vault it is; the
 * persona only remembers where its history begins and what this phone queued.
 */
export function bookRecord(persona: PersonaData, held: HeldVault): VaultRecord {
  const config = vaultConfigOf(held.vault, held.pairing);
  const stored = persona.vaults.find(
    (entry) =>
      entry.config.chainId === config.chainId &&
      entry.config.safe.toLowerCase() === config.safe.toLowerCase(),
  );
  return {
    config,
    guardianLabel: held.pairing.peerLabel,
    createdBlock: stored?.createdBlock ?? 0n,
    createdAtMs: stored?.createdAtMs ?? 0,
    watchedAtMs: stored?.watchedAtMs ?? null,
    queuedHere: stored?.queuedHere ?? [],
    tested: stored?.tested ?? true,
  };
}

export const isLive = (entry: BookVault): boolean => entry.state.kind !== 'inactive';
