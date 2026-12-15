import type { Address } from 'viem';

import type { BookPairing } from '../../modules/signer';
import type { SignerRef } from '../signing/signer';
import type { VaultConfig } from '../vaults/types';
import type { AdapterDeps } from './deps';
import { vaultAt, vaultConfigOf, type HeldVault } from './signerBook';

export interface Held extends HeldVault {
  config: VaultConfig;
}

/** The vault this phone holds under `id` in the given role, read from the signer's book just now. */
export async function heldVault(
  deps: Pick<AdapterDeps, 'book'>,
  id: string,
  role: 'owner' | 'guardian',
  /** A vault handed over to another guardian is `inactive`; only clearing it away still looks at one. */
  withInactive = false,
): Promise<Held | null> {
  const { book } = await deps.book.refresh();
  const found = vaultAt(book, id);
  if (found?.vault.role !== role) return null;
  if (found.vault.state.kind === 'inactive' && !withInactive) return null;
  return { ...found, config: vaultConfigOf(found.vault, found.pairing) };
}

/** The wallet account that owns the vault, which signs and pays for everything the owner does. */
export function ownerSigner(pairing: BookPairing): SignerRef | null {
  return pairing.key.kind === 'account' ? { kind: 'derived', index: pairing.key.index } : null;
}

export interface FreeAccount {
  index: number;
  address: Address;
}

/**
 * The first wallet account no owned vault uses and the signer does not hold back, which the next
 * vault is made with. Null when the wallet has none left.
 */
export async function pickOwnerAccount(
  deps: Pick<AdapterDeps, 'vault' | 'signer' | 'book'>,
): Promise<FreeAccount | null> {
  const [reserved, accounts, state] = await Promise.all([
    deps.vault.reservedAccounts(),
    deps.signer.accounts(),
    deps.book.refresh(),
  ]);
  const used = new Set(
    state.book.pairings.flatMap((pairing) =>
      pairing.role === 'owner' && pairing.key.kind === 'account' ? [pairing.key.index] : [],
    ),
  );
  for (const account of accounts) {
    if (account.signer.kind !== 'derived') continue;
    const { index } = account.signer;
    if (!used.has(index) && !reserved.includes(index)) return { index, address: account.address };
  }
  return null;
}

/** The wallet account a guardian's fees come from and its leftovers return to: never one held back. */
export async function pickWalletAccount(
  deps: Pick<AdapterDeps, 'vault' | 'signer'>,
): Promise<FreeAccount | null> {
  const [reserved, accounts] = await Promise.all([
    deps.vault.reservedAccounts(),
    deps.signer.accounts(),
  ]);
  for (const account of accounts) {
    if (account.signer.kind === 'derived' && !reserved.includes(account.signer.index)) {
      return { index: account.signer.index, address: account.address };
    }
  }
  return null;
}
