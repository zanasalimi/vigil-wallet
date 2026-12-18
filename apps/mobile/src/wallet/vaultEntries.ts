import type { PairingBook, WalletId } from '../../modules/signer';
import { displayVaultName } from '../components/vaultName';
import type { VaultKeyRef } from './selection';

export interface VaultEntry {
  kind: 'vault';
  vault: VaultKeyRef;
  name: string;
  delay: '24h' | '48h';
  /** `mismatch` is only known once the chain was read, so the caller says which vaults it is. */
  state: 'ready' | 'setup_not_finished' | 'mismatch';
  /** The wallet that owns the vault, for display. A vault entry is never a signer itself. */
  owner: WalletId | null;
}

const secondsPerHour = 3600;

/**
 * The vaults this phone owns, as the Home menu lists them: owner pins from the signer's book, in its order.
 * A vault this phone only guards is never an entry, nor is one that was forgotten or handed over.
 */
export function vaultEntriesOf(
  book: PairingBook,
  mismatched: (vault: VaultKeyRef) => boolean = () => false,
): VaultEntry[] {
  const entries: VaultEntry[] = [];
  for (const held of book.vaults) {
    if (held.role !== 'owner' || held.state.kind === 'inactive') continue;
    const pairing = book.pairings.find((candidate) => candidate.id === held.pairingId);
    if (pairing === undefined) continue;
    const vault: VaultKeyRef = {
      chainId: Number(held.vault.chainId),
      safe: held.vault.safe as VaultKeyRef['safe'],
    };
    const named = pairing.ownerName.trim() !== '';
    const name = named
      ? displayVaultName(pairing.ownerName)
      : entries.length === 0
        ? 'My vault'
        : `My vault ${String(entries.length + 1)}`;
    entries.push({
      kind: 'vault',
      vault,
      name,
      delay: pairing.cooldownSecs / secondsPerHour >= 48 ? '48h' : '24h',
      state:
        held.state.kind === 'provisional'
          ? 'setup_not_finished'
          : mismatched(vault)
            ? 'mismatch'
            : 'ready',
      owner: pairing.key.kind === 'account' ? (pairing.key.walletId ?? null) : null,
    });
  }
  return entries;
}
