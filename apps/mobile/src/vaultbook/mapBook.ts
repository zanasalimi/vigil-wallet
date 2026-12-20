import { displayVaultName } from '../components/vaultName';
import { displayPeerName } from './names';
import type {
  BookPairing,
  BookVault,
  BookView,
  VaultReading,
  VaultStatus,
  VaultSummary,
} from './types';

const zeroAddress = '0x0000000000000000000000000000000000000000';
const secondsPerHour = 3600n;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function vaultId(vault: BookVault): string {
  return hex(vault.pairing);
}

function statusOf(vault: BookVault, reading: VaultReading | undefined): VaultStatus {
  if (vault.state.kind === 'inactive') return 'replaced';
  if (vault.state.kind === 'provisional') return 'waiting-to-join';
  return reading !== undefined && reading.queue.length > 0 ? 'waiting' : 'quiet';
}

/**
 * Turns the core's book into the two lists the Vault tab draws. A vault the user forgot is
 * left out; one a new guardian took over stays so its owner can remove it.
 */
export function summarizeBook(
  view: BookView,
  readings: ReadonlyMap<string, VaultReading>,
): { owned: VaultSummary[]; guarded: VaultSummary[] } {
  const byPairing = new Map<string, BookPairing>();
  for (const pairing of view.pairings) {
    byPairing.set(hex(pairing.id), pairing);
  }
  const owned: VaultSummary[] = [];
  const guarded: VaultSummary[] = [];
  for (const vault of view.vaults) {
    if (vault.state.kind === 'inactive' && vault.state.successor === zeroAddress) continue;
    const id = vaultId(vault);
    const pairing = byPairing.get(id);
    if (pairing === undefined) continue;
    const reading = readings.get(id);
    const peerName = displayPeerName(pairing.peerLabel, vault.role === 'owner');
    const list = vault.role === 'owner' ? owned : guarded;
    // On both phones the book's owner name is what the owner calls the vault. Only the owner's own
    // list shows it; a guardian sees the owner's phone label instead, which is the person's name.
    const name =
      vault.role === 'owner'
        ? pairing.ownerName.trim() === ''
          ? owned.length === 0
            ? 'My vault'
            : `My vault ${String(owned.length + 1)}`
          : displayVaultName(pairing.ownerName)
        : `${peerName}'s vault`;
    list.push({
      id,
      key: { chainId: vault.vault.chainId, safe: vault.vault.safe },
      role: vault.role,
      name,
      peerName,
      peerAddress: pairing.peer,
      status: statusOf(vault, reading),
      queue: reading?.queue ?? [],
      delayHours: Number(pairing.cooldownSecs / secondsPerHour),
      legacyKey: vault.legacyKey,
      readAt: reading?.readAt ?? null,
      balance: reading?.balance ?? null,
      tokens: reading?.tokens ?? [],
    });
  }
  return { owned, guarded };
}
