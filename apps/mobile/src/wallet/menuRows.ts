import type { Wallet, WalletId } from '../../modules/signer';
import type { MenuRowData } from '../components/Menu';
import { walletCopy } from '../copy/wallets';
import type { HomeSelection } from './selection';
import type { VaultEntry } from './vaultEntries';

/** What a row knows about its total. Fiat or native text is already formatted by the shared formatter. */
export type AmountView =
  | { kind: 'ready'; text: string }
  | { kind: 'stale'; text: string; minutes: number }
  | { kind: 'failed' }
  | { kind: 'none' };

export interface MenuRowsInput {
  wallets: readonly Wallet[];
  vaults: readonly VaultEntry[];
  selection: HomeSelection;
  amountOf: (entry: Wallet | VaultEntry) => AmountView;
  offline: boolean;
}

const dot = ' \u00b7 ';

function amountWords(amount: AmountView, offline: boolean): string {
  switch (amount.kind) {
    case 'ready':
      return amount.text;
    case 'stale':
      return walletCopy.amount.ago(amount.text, amount.minutes);
    case 'failed':
      return walletCopy.amount.couldNotLoad;
    case 'none':
      return offline ? walletCopy.amount.notLoaded : walletCopy.amount.updating;
  }
}

export function menuRowId(entry: Wallet | VaultEntry): string {
  return 'canSign' in entry
    ? `w:${String(entry.id)}`
    : `v:${String(entry.vault.chainId)}:${entry.vault.safe.toLowerCase()}`;
}

export function selectionOfRow(id: string): HomeSelection | null {
  const [kind, first, second] = id.split(':');
  if (kind === 'w' && first !== undefined && /^\d+$/.test(first)) {
    return { kind: 'wallet', id: Number(first) as WalletId };
  }
  if (kind === 'v' && first !== undefined && second !== undefined && /^\d+$/.test(first)) {
    return {
      kind: 'vault',
      vault: { chainId: Number(first), safe: second as `0x${string}` },
    };
  }
  return null;
}

function kindWords(wallet: Wallet): string | null {
  if (wallet.kind === 'watch') return walletCopy.kind.watch;
  if (wallet.kind === 'imported') return walletCopy.kind.imported;
  return null;
}

/** The rows of the wallet menu: every wallet in list order, then the vaults this phone owns. */
export function menuRowsOf(input: MenuRowsInput): MenuRowData[] {
  const { selection, offline } = input;
  const out: MenuRowData[] = [];
  for (const wallet of input.wallets) {
    const amount = amountWords(input.amountOf(wallet), offline);
    const kind = kindWords(wallet);
    const selected = selection.kind === 'wallet' && selection.id === wallet.id;
    out.push({
      id: menuRowId(wallet),
      kind: 'wallet',
      title: wallet.name,
      subtitle: kind === null ? amount : `${amount}${dot}${kind}`,
      address: wallet.address,
      selected,
      label: walletCopy.row.wallet(wallet.name, kind, amount, selected),
    });
  }
  for (const entry of input.vaults) {
    const delay = walletCopy.vault.delay(entry.delay === '48h' ? 48 : 24);
    const selected =
      selection.kind === 'vault' &&
      selection.vault.chainId === entry.vault.chainId &&
      selection.vault.safe.toLowerCase() === entry.vault.safe.toLowerCase();
    const state =
      entry.state === 'setup_not_finished'
        ? walletCopy.vault.setupNotFinished
        : entry.state === 'mismatch'
          ? walletCopy.vault.mismatch
          : null;
    const amount = state ?? amountWords(input.amountOf(entry), offline);
    const subtitle = state ?? `${amount}${dot}${delay}`;
    out.push({
      id: menuRowId(entry),
      kind: 'vault',
      title: entry.name,
      subtitle,
      selected,
      label: walletCopy.row.vault(entry.name, delay, amount, selected),
    });
  }
  return out;
}
