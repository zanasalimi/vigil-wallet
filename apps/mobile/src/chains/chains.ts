import {
  arbitrum,
  arbitrumSepolia,
  base,
  baseSepolia,
  mainnet,
  optimism,
  optimismSepolia,
  polygon,
  polygonAmoy,
  sepolia,
  type Chain as ViemChain,
} from 'viem/chains';

export type NetworkMode = 'testnet' | 'mainnet';

/** How the transaction fee is made up, which decides where the layer-one cost comes from. */
export type FeeModel = 'standard' | 'op-stack' | 'arbitrum';

export interface SupportedChain {
  id: number;
  name: string;
  mode: NetworkMode;
  viem: ViemChain;
  feeModel: FeeModel;
  /** Blocks produced per day, used to turn "the last 30 days" into a block range. */
  blocksPerDay: number;
  /** Whole seconds per block, rounded up; used for lag checks, which are integer arithmetic. */
  blockTimeSecs: number;
  /** Built-in public endpoints from at least two independent operators. */
  rpcUrls: readonly [string, string, ...string[]];
}

export interface NativeInfo {
  symbol: string;
  decimals: 18;
}

// Order is the order shown to the user: the default network leads each mode.
export const supportedChains: readonly SupportedChain[] = [
  {
    id: 11155111,
    name: 'Sepolia',
    mode: 'testnet',
    viem: sepolia,
    feeModel: 'standard',
    blocksPerDay: 7200,
    blockTimeSecs: 12,
    rpcUrls: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://rpc.sepolia.ethpandaops.io'],
  },
  {
    id: 84532,
    name: 'Base Sepolia',
    mode: 'testnet',
    viem: baseSepolia,
    feeModel: 'op-stack',
    blocksPerDay: 43200,
    blockTimeSecs: 2,
    // The first serves log ranges of 10,000 blocks, which the vault history reads need; the
    // others stop far lower but hold up under the vault list's burst of reads, which the free
    // gateways that serve long ranges turn away.
    rpcUrls: [
      'https://base-sepolia-rpc.publicnode.com',
      'https://sepolia.base.org',
      'https://base-sepolia-public.nodies.app',
    ],
  },
  {
    id: 421614,
    name: 'Arbitrum Sepolia',
    mode: 'testnet',
    viem: arbitrumSepolia,
    feeModel: 'arbitrum',
    blocksPerDay: 345600,
    blockTimeSecs: 1,
    rpcUrls: [
      'https://sepolia-rollup.arbitrum.io/rpc',
      'https://arbitrum-sepolia-rpc.publicnode.com',
    ],
  },
  {
    id: 11155420,
    name: 'OP Sepolia',
    mode: 'testnet',
    viem: optimismSepolia,
    feeModel: 'op-stack',
    blocksPerDay: 43200,
    blockTimeSecs: 2,
    rpcUrls: ['https://sepolia.optimism.io', 'https://optimism-sepolia-rpc.publicnode.com'],
  },
  {
    id: 80002,
    name: 'Polygon Amoy',
    mode: 'testnet',
    viem: polygonAmoy,
    feeModel: 'standard',
    blocksPerDay: 43200,
    blockTimeSecs: 2,
    // Only the first serves the 10,000-block log ranges the vault history reads; the second
    // stops at 100 and covers the other reads.
    rpcUrls: ['https://polygon-amoy-bor-rpc.publicnode.com', 'https://polygon-amoy.drpc.org'],
  },
  {
    id: 1,
    name: 'Ethereum',
    mode: 'mainnet',
    viem: mainnet,
    feeModel: 'standard',
    blocksPerDay: 7200,
    blockTimeSecs: 12,
    rpcUrls: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'],
  },
  {
    id: 8453,
    name: 'Base',
    mode: 'mainnet',
    viem: base,
    feeModel: 'op-stack',
    blocksPerDay: 43200,
    blockTimeSecs: 2,
    rpcUrls: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'],
  },
  {
    id: 42161,
    name: 'Arbitrum One',
    mode: 'mainnet',
    viem: arbitrum,
    feeModel: 'arbitrum',
    blocksPerDay: 345600,
    blockTimeSecs: 1,
    rpcUrls: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'],
  },
  {
    id: 10,
    name: 'OP Mainnet',
    mode: 'mainnet',
    viem: optimism,
    feeModel: 'op-stack',
    blocksPerDay: 43200,
    blockTimeSecs: 2,
    rpcUrls: ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com'],
  },
  {
    id: 137,
    name: 'Polygon PoS',
    mode: 'mainnet',
    viem: polygon,
    feeModel: 'standard',
    blocksPerDay: 43200,
    blockTimeSecs: 2,
    rpcUrls: ['https://polygon.drpc.org', 'https://1rpc.io/matic'],
  },
];

export function chainsForMode(mode: NetworkMode): readonly SupportedChain[] {
  return supportedChains.filter((chain) => chain.mode === mode);
}

export function defaultChain(mode: NetworkMode): SupportedChain {
  const first = chainsForMode(mode)[0];
  if (first === undefined) throw new Error('chain table has no entry for the mode');
  return first;
}

/** Throws for an id outside the table; callers that take outside input use `classifyChain`. */
export function chainById(id: number): SupportedChain {
  const chain = supportedChains.find((entry) => entry.id === id);
  if (chain === undefined) throw new Error(`unsupported chain ${String(id)}`);
  return chain;
}

export type ChainClass =
  | { kind: 'ok'; chain: SupportedChain }
  | { kind: 'other-mode'; chain: SupportedChain }
  | { kind: 'unknown' };

/** Sorts a chain id from a QR code or link into usable, wrong-mode or unknown. */
export function classifyChain(id: number, mode: NetworkMode): ChainClass {
  const chain = supportedChains.find((entry) => entry.id === id);
  if (chain === undefined) return { kind: 'unknown' };
  return chain.mode === mode ? { kind: 'ok', chain } : { kind: 'other-mode', chain };
}

export function nativeInfo(chain: SupportedChain): NativeInfo {
  return { symbol: chain.viem.nativeCurrency.symbol, decimals: 18 };
}
