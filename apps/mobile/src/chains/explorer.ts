import { supportedChains } from './chains';

/** The block explorer page for one transaction, or null when the network has no explorer. */
export function explorerTxUrl(chainId: number, hash: string): string | null {
  const base = supportedChains.find((chain) => chain.id === chainId)?.viem.blockExplorers?.default
    .url;
  return base === undefined ? null : `${base}/tx/${hash}`;
}
