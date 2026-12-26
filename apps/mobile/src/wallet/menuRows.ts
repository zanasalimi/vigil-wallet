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
  /** How long the menu has waited for a total that was never read: a skeleton, then "Updating...", then "Couldn't load". */
  waited?: RowWait;
}

export type RowWait = 'quick' | 'updating' | 'failed';

/** The kit's ladder for a row with nothing cached: a skeleton line, the words at 2 s, a failure at 10 s. */
export const rowWaitSteps = { updatingAfterMs: 2000, failedAfterMs: 10_000 } as const;

const dot = ' \u00b7 ';

function amountWords(amount: AmountView, offline: boolean, waited: RowWait): string {
  switch (amount.kind) {
    case 'ready':
      return amount.text;
    case 'stale':
      return walletCopy.amount.ago(amount.text, amount.minutes);
    case 'failed':
      return walletCopy.amount.couldNotLoad;
    case 'none':
      if (offline) return walletCopy.amount.notLoaded;
      return waited === 'failed' ? walletCopy.amount.couldNotLoad : walletCopy.amount.updating;
  }
}

/** A row with nothing to show yet and no word to say yet draws a skeleton line under its name. */
function waiting(amount: AmountView, offline: boolean, waited: RowWait): boolean {
  return amount.kind === 'none' && !offline && waited === 'quick';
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
  const waited = input.waited ?? 'updating';
  const out: MenuRowData[] = [];
  for (const wallet of input.wallets) {
    const amount = amountWords(input.amountOf(wallet), offline, waited);
    const kind = kindWords(wallet);
    const selected = selection.kind === 'wallet' && selection.id === wallet.id;
    out.push({
      id: menuRowId(wallet),
      kind: 'wallet',
      title: wallet.name,
      subtitle: kind === null ? amount : `${amount}${dot}${kind}`,
      ...(waiting(input.amountOf(wallet), offline, waited) ? { loading: true } : {}),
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
    const amount = state ?? amountWords(input.amountOf(entry), offline, waited);
    const subtitle = state ?? `${amount}${dot}${delay}`;
    out.push({
      id: menuRowId(entry),
      kind: 'vault',
      title: entry.name,
      subtitle,
      ...(state === null && waiting(input.amountOf(entry), offline, waited)
        ? { loading: true }
        : {}),
      selected,
      label: walletCopy.row.vault(entry.name, delay, amount, selected),
    });
  }
  return out;
}
