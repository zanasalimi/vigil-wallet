import type { Address } from 'viem';

import type { BookPairing } from '../../modules/signer';
import type { WalletId } from '../signing/signer';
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

/** The wallet that owns the vault, which signs and pays for everything the owner does. */
export function ownerSigner(pairing: BookPairing): WalletId | null {
  return pairing.key.kind === 'account' ? (pairing.key.walletId ?? null) : null;
}

export interface FreeAccount {
  walletId: WalletId;
  address: Address;
}

/**
 * The first wallet from the recovery phrase that owns no vault yet, which the next vault is made
 * with. The signer lists only wallets it can use, so a reserved account never appears. Null when
 * none is left.
 */
export async function pickOwnerAccount(
  deps: Pick<AdapterDeps, 'signer'>,
  preferred?: WalletId,
): Promise<FreeAccount | null> {
  const accounts = await deps.signer.accounts();
  const free = accounts.find(
    (account) =>
      account.kind === 'derived' &&
      !account.ownsVault &&
      (preferred === undefined || account.walletId === preferred),
  );
  return free === undefined ? null : { walletId: free.walletId, address: free.address };
}

/** The wallet a guardian's fees come from and its leftovers return to. */
export async function pickWalletAccount(
  deps: Pick<AdapterDeps, 'signer'>,
  preferred?: WalletId,
): Promise<FreeAccount | null> {
  const accounts = await deps.signer.accounts();
  const first = accounts.find(
    (account) =>
      account.kind === 'derived' && (preferred === undefined || account.walletId === preferred),
  );
  return first === undefined ? null : { walletId: first.walletId, address: first.address };
}
