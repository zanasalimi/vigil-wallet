import { componentCopy } from '../copy/components';
import { sanitizeDappText } from '../walletconnect/sanitize';
import type { VaultRole } from './RoleChip';

// Owner names come from another person, so they are cut to what fits a line and never trusted.
// Code points stand in for graphemes: the runtime has no grapheme segmenter.
const maxNameLength = 32;

/** A vault name safe to draw. An empty or all-invisible name falls back to a word, never an address. */
export function displayVaultName(raw: string | undefined): string {
  const cleaned = sanitizeDappText((raw ?? '').normalize('NFC'), maxNameLength);
  return cleaned === '' ? componentCopy.vault.unnamed : cleaned;
}

/** What a screen reader says for a vault name and the role of the person looking at it. */
export function vaultSpoken(name: string, role: VaultRole): string {
  const spokenRole =
    role === 'owner' ? componentCopy.role.ownerSpoken : componentCopy.role.guardianSpoken;
  return `${name}, ${spokenRole}`;
}
