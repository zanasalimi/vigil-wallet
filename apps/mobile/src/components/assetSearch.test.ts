import {
  filterRows,
  fold,
  groupRows,
  matchRank,
  otherNetworkMatches,
  type SheetRow,
} from './assetSearch';

const usdcAddress = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

function row(id: string, patch: Partial<SheetRow>): SheetRow {
  return {
    id,
    chainId: 1,
    chainName: 'Sepolia',
    symbol: 'ETH',
    name: 'Ether',
    address: null,
    section: 'all',
    ...patch,
  };
}

const rows: SheetRow[] = [
  row('eth', {}),
  row('usdc', { symbol: 'USDC', name: 'USD Coin', address: usdcAddress }),
  row('usdc-base', { chainId: 2, chainName: 'Base Sepolia', symbol: 'USDC', name: 'USD Coin' }),
  row('weth', {
    symbol: 'WETH',
    name: 'Wrapped Ether',
    address: '0x2222222222222222222222222222222222222222',
  }),
];

describe('asset search', () => {
  it('folds case and accents', () => {
    expect(fold('  Éther ')).toBe('ether');
  });

  it('ranks a symbol prefix before a name match', () => {
    expect(filterRows(rows, 'eth', null).map((r) => r.id)).toEqual(['eth', 'weth']);
    expect(matchRank(row('x', { symbol: 'WETH', name: 'Wrapped Ether' }), 'eth')).toBe(3);
  });

  it('matches name, symbol and network, ignoring case', () => {
    expect(filterRows(rows, 'COIN', null).map((r) => r.id)).toEqual(['usdc', 'usdc-base']);
    expect(filterRows(rows, 'base', null).map((r) => r.id)).toEqual(['usdc-base']);
  });

  it('finds a token by its pasted contract address, in any letter case', () => {
    expect(filterRows(rows, usdcAddress.toLowerCase(), null).map((r) => r.id)).toEqual(['usdc']);
    expect(filterRows(rows, ` ${usdcAddress} `, null).map((r) => r.id)).toEqual(['usdc']);
  });

  it('never invents a row for an address the list does not carry', () => {
    expect(filterRows(rows, '0x3333333333333333333333333333333333333333', null)).toEqual([]);
  });

  it('combines the network filter with the query', () => {
    expect(filterRows(rows, 'usdc', 2).map((r) => r.id)).toEqual(['usdc-base']);
    expect(filterRows(rows, '', 1).map((r) => r.id)).toEqual(['eth', 'usdc', 'weth']);
  });

  it('counts the other networks that match', () => {
    expect(otherNetworkMatches(rows, 'usdc', 1)).toBe(1);
    expect(otherNetworkMatches(rows, 'usdc', null)).toBe(0);
  });

  it('groups by section and drops empty ones', () => {
    const mixed = [row('a', { section: 'held' }), row('b', { section: 'other' })];
    const groups = groupRows(mixed, [
      { id: 'other', title: 'Other' },
      { id: 'held', title: 'Held' },
      { id: 'none', title: 'None' },
    ]);
    expect(groups.map((g) => g.section.id)).toEqual(['other', 'held']);
  });
});
