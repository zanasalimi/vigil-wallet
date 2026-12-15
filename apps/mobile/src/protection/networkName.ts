import { supportedChains } from '../chains/chains';

/** The words a per-network reason uses; a reason with no network speaks of the connection. */
export function networkNameOf(chainId: number | null): string {
  if (chainId === null) return 'your network';
  return supportedChains.find((chain) => chain.id === chainId)?.name ?? 'this network';
}
