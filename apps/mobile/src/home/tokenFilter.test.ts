import type { HomeRow } from './model';
import { filterTokens, tokenNetworks } from './tokenFilter';

const row = (over: Partial<HomeRow>): HomeRow =>
  ({
    key: 'k',
    chainId: 1,
    chainName: 'Ethereum',
    symbol: 'ETH',
    name: 'Ether',
    displayName: 'Ethereum',
    ...over,
  }) as HomeRow;

const rows = [
  row({ key: 'a', symbol: 'ETH', displayName: 'Ethereum' }),
  row({ key: 'b', chainId: 8453, chainName: 'Base', symbol: 'USDC', displayName: 'USD Coin' }),
  row({ key: 'c', chainId: 42161, chainName: 'Arbitrum', symbol: 'ARB', displayName: 'Arbitrum' }),
];

describe('filterTokens', () => {
  it('keeps every row with no network and no search', () => {
    expect(filterTokens(rows, null, '').map((r) => r.key)).toEqual(['a', 'b', 'c']);
  });
  it('keeps only the chosen network', () => {
    expect(filterTokens(rows, 8453, '').map((r) => r.key)).toEqual(['b']);
  });
  it('matches the name or the symbol, ignoring case and spaces at the ends', () => {
    expect(filterTokens(rows, null, '  usd ').map((r) => r.key)).toEqual(['b']);
    expect(filterTokens(rows, null, 'arb').map((r) => r.key)).toEqual(['c']);
  });
  it('combines both', () => {
    expect(filterTokens(rows, 1, 'usd')).toEqual([]);
  });
});

describe('tokenNetworks', () => {
  it('lists each network once, in the order its first token appears', () => {
    expect(tokenNetworks([...rows, ...rows.slice(0, 1)])).toEqual([
      { id: 1, name: 'Ethereum' },
      { id: 8453, name: 'Base' },
      { id: 42161, name: 'Arbitrum' },
    ]);
  });
});
