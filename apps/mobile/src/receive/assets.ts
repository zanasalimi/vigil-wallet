import type { Address } from 'viem';

import type { SupportedChain } from '../chains/chains';
import { copy } from '../copy/copy';
import { listedTokensFor } from '../tokens/lists';

export interface ReceiveAsset {
  id: string;
  chainId: number;
  chainName: string;
  symbol: string;
  name: string;
  /** The token contract; null for the network's own coin. */
  address: Address | null;
  native: boolean;
}

/** The coin of each network, then the tokens the bundled lists name on it, in network order. */
export function receiveAssets(chains: readonly SupportedChain[]): ReceiveAsset[] {
  return chains.flatMap((chain) => [
    {
      id: `${String(chain.id)}:native`,
      chainId: chain.id,
      chainName: chain.name,
      symbol: chain.viem.nativeCurrency.symbol,
      name: chain.viem.nativeCurrency.name,
      address: null,
      native: true,
    },
    ...listedTokensFor(chain.id).map((token) => ({
      id: `${String(chain.id)}:${token.address}`,
      chainId: chain.id,
      chainName: chain.name,
      symbol: token.symbol,
      name: token.name,
      address: token.address,
      native: false,
    })),
  ]);
}

export function assetLabel(asset: ReceiveAsset): string {
  return copy.receive.assetLabel(asset.symbol, asset.chainName);
}

export function receiveNote(asset: ReceiveAsset): string {
  return asset.native
    ? copy.receive.worksEverywhereBody(asset.chainName)
    : copy.receive.worksEverywhereTokenBody(asset.symbol, asset.chainName);
}
