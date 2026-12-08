import { getAddress, type Address } from 'viem';

export interface ListedToken {
  chainId: number;
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
  /** Which bundled list the entry comes from, shown on token detail. */
  source: 'uniswap' | 'vigil-testnet';
}

type Row = readonly [
  chainId: number,
  address: string,
  symbol: string,
  name: string,
  decimals: number,
];

// Bundled snapshots, updated with each release. Addresses are written in lower case and
// checksummed on load so a typo in letter case cannot slip into the list.
const mainnetRows: readonly Row[] = [
  [1, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'USDC', 'USD Coin', 6],
  [1, '0xdac17f958d2ee523a2206206994597c13d831ec7', 'USDT', 'Tether USD', 6],
  [1, '0x6b175474e89094c44da98b954eedeac495271d0f', 'DAI', 'Dai Stablecoin', 18],
  [1, '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', 'WETH', 'Wrapped Ether', 18],
  [1, '0x514910771af9ca656af840dff83e8264ecf986ca', 'LINK', 'Chainlink', 18],
  [8453, '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', 'USDC', 'USD Coin', 6],
  [8453, '0x50c5725949a6f0c72e6c4a641f24049a917db0cb', 'DAI', 'Dai Stablecoin', 18],
  [8453, '0x4200000000000000000000000000000000000006', 'WETH', 'Wrapped Ether', 18],
  [42161, '0xaf88d065e77c8cc2239327c5edb3a432268e5831', 'USDC', 'USD Coin', 6],
  [42161, '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', 'USDT', 'Tether USD', 6],
  [42161, '0x912ce59144191c1204e64559fe8253a0e49e6548', 'ARB', 'Arbitrum', 18],
  [42161, '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', 'WETH', 'Wrapped Ether', 18],
  [10, '0x0b2c639c533813f4aa9d7837caf62653d097ff85', 'USDC', 'USD Coin', 6],
  [10, '0x94b008aa00579c1307b0ef2c499ad98a8ce58e58', 'USDT', 'Tether USD', 6],
  [10, '0x4200000000000000000000000000000000000042', 'OP', 'Optimism', 18],
  [10, '0x4200000000000000000000000000000000000006', 'WETH', 'Wrapped Ether', 18],
  [137, '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', 'USDC', 'USD Coin', 6],
  [137, '0xc2132d05d31c914a87c6611c10748aeb04b58e8f', 'USDT', 'Tether USD', 6],
  [137, '0x7ceb23fd6bc0add59e62ac25578270cff1b9f619', 'WETH', 'Wrapped Ether', 18],
];

const testnetRows: readonly Row[] = [
  [11155111, '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', 'USDC', 'USD Coin', 6],
  [11155111, '0xfff9976782d46cc05630d1f6ebab18b2324d6b14', 'WETH', 'Wrapped Ether', 18],
  [11155111, '0x779877a7b0d9e8603169ddbd7836e478b4624789', 'LINK', 'Chainlink', 18],
  [84532, '0x036cbd53842c5426634e7929541ec2318f3dcf7e', 'USDC', 'USD Coin', 6],
  [84532, '0x4200000000000000000000000000000000000006', 'WETH', 'Wrapped Ether', 18],
  [421614, '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d', 'USDC', 'USD Coin', 6],
  [11155420, '0x5fd84259d66cd46123540766be93dfe6d43130d7', 'USDC', 'USD Coin', 6],
  [11155420, '0x4200000000000000000000000000000000000006', 'WETH', 'Wrapped Ether', 18],
  [80002, '0x41e94eb019c0762f9bfcf9fb1e58725bfb0e7582', 'USDC', 'USD Coin', 6],
];

function build(rows: readonly Row[], source: ListedToken['source']): ListedToken[] {
  return rows.map(([chainId, address, symbol, name, decimals]) => ({
    chainId,
    address: getAddress(address),
    symbol,
    name,
    decimals,
    source,
  }));
}

export const listedTokens: readonly ListedToken[] = [
  ...build(mainnetRows, 'uniswap'),
  ...build(testnetRows, 'vigil-testnet'),
];

export function listedTokensFor(chainId: number): readonly ListedToken[] {
  return listedTokens.filter((token) => token.chainId === chainId);
}

export function findListedToken(chainId: number, address: string): ListedToken | undefined {
  const lower = address.toLowerCase();
  return listedTokens.find(
    (token) => token.chainId === chainId && token.address.toLowerCase() === lower,
  );
}
