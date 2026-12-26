import type { Address } from 'viem';

import type { Wallet, WalletId } from '../../modules/signer';

/** Names a vault by what is public about it; a vault never carries a wallet id, so it cannot be passed as a signer. */
export interface VaultKeyRef {
  chainId: number;
  safe: Address;
}

export type HomeSelection =
  { kind: 'wallet'; id: WalletId } | { kind: 'vault'; vault: VaultKeyRef };

/** What the persona's sealed store keeps about the Home pill. */
export interface WalletSelectionData {
  selection: HomeSelection;
  /** What Send, Receive, Token, Activity, Approvals and Settings act on. */
  lastWallet: WalletId;
  /** The fee payer and default signer: always a wallet that can sign. */
  lastSigning: WalletId;
}

export interface ResolvedSelection {
  selection: HomeSelection;
  lastWallet: Wallet;
  lastSigning: Wallet;
}

function sameVault(a: VaultKeyRef, b: VaultKeyRef): boolean {
  return a.chainId === b.chainId && a.safe.toLowerCase() === b.safe.toLowerCase();
}

/**
 * Turns what was stored into a selection that exists now. A wallet that is gone, or a vault that
 * is forgotten, falls back to the first wallet that signs; nothing here ever switches wallets
 * for any other reason. Null when no wallet can sign, so a screen has nothing to act for.
 */
export function resolveSelection(
  stored: WalletSelectionData | null,
  wallets: readonly Wallet[],
  vaults: readonly VaultKeyRef[],
): ResolvedSelection | null {
  const firstSigning = wallets.find((wallet) => wallet.canSign);
  if (firstSigning === undefined) return null;
  const byId = (id: WalletId | undefined): Wallet | undefined =>
    wallets.find((wallet) => wallet.id === id);
  const lastSigning =
    byId(stored?.lastSigning)?.canSign === true ? byId(stored?.lastSigning) : undefined;
  const lastWallet = byId(stored?.lastWallet) ?? firstSigning;
  const signing = lastSigning ?? firstSigning;
  const wanted = stored?.selection;
  if (wanted?.kind === 'vault' && vaults.some((vault) => sameVault(vault, wanted.vault))) {
    return { selection: wanted, lastWallet, lastSigning: signing };
  }
  const chosen = wanted?.kind === 'wallet' ? byId(wanted.id) : undefined;
  const current = chosen ?? (wanted?.kind === 'vault' ? lastWallet : firstSigning);
  return {
    selection: { kind: 'wallet', id: current.id },
    lastWallet: current,
    lastSigning: current.canSign ? current : signing,
  };
}
