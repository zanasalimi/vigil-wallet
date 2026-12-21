import { chainsForMode } from '../chains/chains';
import { copy } from '../copy/copy';
import { listedTokensFor } from '../tokens/lists';
import { receiveAssets, receiveNote, receiveRows } from './assets';

describe('receiveAssets', () => {
  it('lists each test network coin, then the listed tokens on that network', () => {
    const assets = receiveAssets(chainsForMode('testnet'));
    expect(assets.map((a) => `${a.symbol}@${a.chainName}`).slice(0, 4)).toEqual([
      'ETH@Sepolia',
      'USDC@Sepolia',
      'WETH@Sepolia',
      'LINK@Sepolia',
    ]);
    expect(assets.some((a) => a.chainName === 'Base')).toBe(false);
  });

  it('lists the mainnet networks only in mainnet mode', () => {
    const assets = receiveAssets(chainsForMode('mainnet'));
    const names = new Set(assets.map((a) => a.chainName));
    expect([...names]).toEqual(['Ethereum', 'Base', 'Arbitrum One', 'OP Mainnet', 'Polygon PoS']);
    expect(assets.filter((a) => a.native).map((a) => a.symbol)).toEqual([
      'ETH',
      'ETH',
      'ETH',
      'ETH',
      'POL',
    ]);
  });

  it('carries every listed token of an enabled network and no others', () => {
    const chains = chainsForMode('mainnet').filter((c) => c.id === 8453);
    const assets = receiveAssets(chains);
    expect(assets.length).toBe(1 + listedTokensFor(8453).length);
    expect(assets.find((a) => a.symbol === 'USDC')?.address).toBe(
      '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    );
  });

  it('gives each entry its own id', () => {
    const assets = receiveAssets(chainsForMode('mainnet'));
    expect(new Set(assets.map((a) => a.id)).size).toBe(assets.length);
  });

  it('names the network to pick and says test money exists only there', () => {
    const assets = receiveAssets(chainsForMode('testnet'));
    const usdc = assets.find((a) => a.symbol === 'USDC' && a.chainName === 'Base Sepolia');
    const eth = assets[0];
    if (usdc === undefined || eth === undefined) throw new Error('missing');
    expect(receiveNote(usdc)).toBe(
      'Tell the sender to pick Base Sepolia. USDC here is test money and only exists on Base Sepolia.',
    );
    expect(receiveNote(eth)).toMatch(/^Tell the sender to pick Sepolia\./);
    expect(copy.receive.worksEverywhereTitle).not.toMatch(/works on every network/i);
  });

  it('says funds sent on another real network arrive there, not here', () => {
    const eth = receiveAssets(chainsForMode('mainnet'))[0];
    if (eth === undefined) throw new Error('missing');
    expect(receiveNote(eth)).toBe(
      'Tell the sender to pick Ethereum. Funds sent on another network arrive there, not here.',
    );
  });

  it('puts coins under Popular and listed tokens under All assets, with no balances', () => {
    const rows = receiveRows(receiveAssets(chainsForMode('testnet')));
    expect(rows.filter((r) => r.section === 'popular').every((r) => r.address === null)).toBe(true);
    expect(rows.filter((r) => r.section === 'all').every((r) => r.address !== null)).toBe(true);
    expect(rows.some((r) => r.balance !== undefined)).toBe(false);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });
});
