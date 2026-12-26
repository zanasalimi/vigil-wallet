export type NetworkMode = 'testnet' | 'mainnet';

const chainsByMode: Readonly<Record<NetworkMode, readonly number[]>> = {
  testnet: [11155111, 84532, 421614, 11155420, 80002],
  mainnet: [1, 8453, 42161, 10, 137],
};

export interface NetworkContext {
  mode: NetworkMode;
  /** Chains the user has switched on within the current mode. */
  enabledChainIds: ReadonlySet<number>;
}

export type ChainStatus = 'available' | 'disabled' | 'other_mode' | 'unknown';

export function chainStatus(chainId: number, network: NetworkContext): ChainStatus {
  if (chainsByMode[network.mode].includes(chainId)) {
    return network.enabledChainIds.has(chainId) ? 'available' : 'disabled';
  }
  const otherMode: NetworkMode = network.mode === 'testnet' ? 'mainnet' : 'testnet';
  return chainsByMode[otherMode].includes(chainId) ? 'other_mode' : 'unknown';
}

const caip2Pattern = /^eip155:(0|[1-9]\d{0,14})$/;

/** The numeric chain of an `eip155:<id>` identifier, or null for anything else. */
export function parseEip155Chain(caip2: string): number | null {
  const match = caip2Pattern.exec(caip2);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** Decodes the `0x`-prefixed chain ID of `wallet_switchEthereumChain`. */
export function parseHexChainId(hex: unknown): number | null {
  if (typeof hex !== 'string' || !/^0x[0-9a-f]{1,13}$/i.test(hex)) return null;
  const value = Number.parseInt(hex, 16);
  return value > 0 && Number.isSafeInteger(value) ? value : null;
}

const chainNames: Readonly<Record<number, string>> = {
  1: 'Ethereum',
  8453: 'Base',
  42161: 'Arbitrum One',
  10: 'OP Mainnet',
  137: 'Polygon',
  11155111: 'Sepolia',
  84532: 'Base Sepolia',
  421614: 'Arbitrum Sepolia',
  11155420: 'OP Sepolia',
  80002: 'Polygon Amoy',
  // Named only so a refusal can say what was asked for; Vigil does not support it.
  324: 'zkSync Era',
};

/** The plain name of a network Vigil knows, or null. Words for people never carry a raw chain id. */
export function knownChainName(chainId: number): string | null {
  return chainNames[chainId] ?? null;
}

export function chainName(chainId: number): string {
  return knownChainName(chainId) ?? 'Unknown network';
}
