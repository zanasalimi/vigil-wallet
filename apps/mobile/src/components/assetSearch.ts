/** One line in the asset drawer, whatever screen opened it. */
export interface SheetRow {
  id: string;
  chainId: number;
  chainName: string;
  symbol: string;
  name: string;
  /** The token contract, or null for the network's own coin. */
  address: string | null;
  /** Which section of the drawer the row belongs to. */
  section: string;
  /** Send only: what the wallet holds, already formatted. Fiat is a separate figure, never merged. */
  balance?: { text: string; fiat: string | null };
  /** Set when the row cannot be chosen; the reason is shown under the title. */
  unavailable?: string;
  /** A token the wallet holds that is not on a vetted list. */
  unverified?: boolean;
}

export interface SheetNetwork {
  id: number;
  name: string;
}

/** Lower case with accents removed, so "ethér" finds "Ether". */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .trim();
}

/**
 * How well a row matches the query, lower is better, or null for no match. A symbol that starts
 * with the query comes first. A pasted contract address matches only a row that already carries
 * that exact address, so searching can never introduce an asset the lists do not know.
 */
export function matchRank(row: SheetRow, query: string): number | null {
  const needle = fold(query);
  if (needle === '') return 0;
  const symbol = fold(row.symbol);
  if (symbol === needle) return 0;
  if (symbol.startsWith(needle)) return 1;
  if (row.address !== null && row.address.toLowerCase() === needle) return 2;
  if (fold(row.name).includes(needle)) return 3;
  if (fold(row.chainName).includes(needle)) return 4;
  if (symbol.includes(needle)) return 5;
  return null;
}

export function filterRows(
  rows: readonly SheetRow[],
  query: string,
  chainId: number | null,
): SheetRow[] {
  const ranked: { row: SheetRow; rank: number; order: number }[] = [];
  rows.forEach((row, order) => {
    if (chainId !== null && row.chainId !== chainId) return;
    const rank = matchRank(row, query);
    if (rank !== null) ranked.push({ row, rank, order });
  });
  // Stable within a section: the caller's order is the tie-break.
  ranked.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return ranked.map((entry) => entry.row);
}

/** How many other networks have a match, for "Found on 2 other networks". */
export function otherNetworkMatches(
  rows: readonly SheetRow[],
  query: string,
  chainId: number | null,
): number {
  if (chainId === null) return 0;
  const found = new Set<number>();
  for (const row of rows) {
    if (row.chainId !== chainId && matchRank(row, query) !== null) found.add(row.chainId);
  }
  return found.size;
}

export interface SheetSection {
  id: string;
  title: string;
}

/** Groups rows under their sections in the order given, leaving out sections with no rows. */
export function groupRows(
  rows: readonly SheetRow[],
  sections: readonly SheetSection[],
): { section: SheetSection; rows: SheetRow[] }[] {
  return sections
    .map((section) => ({ section, rows: rows.filter((row) => row.section === section.id) }))
    .filter((group) => group.rows.length > 0);
}
