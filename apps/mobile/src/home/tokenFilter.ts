import type { HomeRow } from './model';

/** The Tokens list narrowed by one network chip and the search text. */
export function filterTokens(
  rows: readonly HomeRow[],
  chainId: number | null,
  search: string,
): HomeRow[] {
  const needle = search.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (chainId === null || row.chainId === chainId) &&
      (needle === '' ||
        row.displayName.toLowerCase().includes(needle) ||
        row.symbol.toLowerCase().includes(needle)),
  );
}

/** One chip per network that has a token in the list. */
export function tokenNetworks(rows: readonly HomeRow[]): { id: number; name: string }[] {
  const seen = new Map<number, string>();
  for (const row of rows) if (!seen.has(row.chainId)) seen.set(row.chainId, row.chainName);
  return [...seen].map(([id, name]) => ({ id, name }));
}
