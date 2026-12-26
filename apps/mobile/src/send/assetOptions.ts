import type { SheetRow, SheetSection } from '../components/assetSearch';
import type { SupportedChain } from '../chains/chains';
import { assetSheetCopy } from '../copy/assetSheet';
import type { HomeRow } from '../home/model';
import { formatBalance } from '../money/amount';
import { listedTokensFor } from '../tokens/lists';

export const sendSections: readonly SheetSection[] = [
  { id: 'held', title: assetSheetCopy.sections.held },
  { id: 'other', title: assetSheetCopy.sections.other },
];

function balanceText(balance: bigint, decimals: number, symbol: string): string {
  return `${formatBalance(balance, decimals, symbol)} ${symbol}`;
}

function byValue(a: HomeRow, b: HomeRow): number {
  if (a.fiatE18 !== b.fiatE18) {
    if (a.fiatE18 === null) return 1;
    if (b.fiatE18 === null) return -1;
    return a.fiatE18 > b.fiatE18 ? -1 : 1;
  }
  return a.symbol.localeCompare(b.symbol) || a.chainName.localeCompare(b.chainName);
}

/** A token the person did not vet or chose to hide is never picked for them. */
const offerable = (row: HomeRow): boolean =>
  row.token === null || (row.listed && row.hiddenReason === null && row.lookalikeOf === null);

/**
 * What Send starts on, from one network's rows: the held asset worth the most, the coin first where
 * nothing has a price, and the coin when nothing is held.
 */
export function defaultAsset(rows: readonly HomeRow[]): HomeRow | undefined {
  const coinFirst = [...rows].sort((a, b) => Number(b.token === null) - Number(a.token === null));
  const held = coinFirst.filter((row) => row.balance > 0n && offerable(row));
  const best = held.reduce<HomeRow | undefined>(
    (top, row) => (top === undefined || (row.fiatE18 ?? -1n) > (top.fiatE18 ?? -1n) ? row : top),
    undefined,
  );
  return best ?? coinFirst.find((row) => row.token === null);
}

/**
 * What the Send drawer lists, from the balances of every enabled network. Only assets with a balance
 * can be chosen. The rest are listed so that a missing asset is explained, never hidden: the
 * wallet's own zero rows and the vetted-list tokens it does not hold. No other token is ever added,
 * whatever is typed into the search.
 */
export function sendRows(rows: readonly HomeRow[], chains: readonly SupportedChain[]): SheetRow[] {
  const known = new Set(
    rows.map((row) => `${String(row.chainId)}:${row.token?.toLowerCase() ?? ''}`),
  );
  const toRow = (row: HomeRow): SheetRow => {
    const held = row.balance > 0n;
    return {
      id: row.key,
      chainId: row.chainId,
      chainName: row.chainName,
      symbol: row.symbol,
      name: row.name,
      address: row.token,
      section: held ? 'held' : 'other',
      balance: { text: balanceText(row.balance, row.decimals, row.symbol), fiat: row.fiat },
      ...(held ? {} : { unavailable: assetSheetCopy.none }),
      ...(held && !row.listed ? { unverified: true } : {}),
    };
  };
  const ordered = [...rows].sort(byValue);
  const unheld: SheetRow[] = chains.flatMap((chain) =>
    listedTokensFor(chain.id)
      .filter((token) => !known.has(`${String(chain.id)}:${token.address.toLowerCase()}`))
      .map((token) => ({
        id: `${String(chain.id)}:${token.address}`,
        chainId: chain.id,
        chainName: chain.name,
        symbol: token.symbol,
        name: token.name,
        address: token.address,
        section: 'other',
        balance: { text: balanceText(0n, token.decimals, token.symbol), fiat: null },
        unavailable: assetSheetCopy.none,
      })),
  );
  const mapped = ordered.map(toRow);
  return [
    ...mapped.filter((row) => row.section === 'held'),
    ...mapped.filter((row) => row.section === 'other'),
    ...unheld,
  ];
}

/** The drawer opens on the current network when something is held there, else on all of them. */
export function startNetwork(rows: readonly SheetRow[], chainId: number): number | null {
  return rows.some((row) => row.chainId === chainId && row.section === 'held') ? chainId : null;
}
