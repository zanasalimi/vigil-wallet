import type { Address } from 'viem';

import type { SupportedChain } from '../chains/chains';
import { copy } from '../copy/copy';
import type { SheetRow, SheetSection } from '../components/assetSearch';
import { assetSheetCopy } from '../copy/assetSheet';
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
  /** Test money only exists on its own network. */
  testnet: boolean;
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
      testnet: chain.viem.testnet === true,
    },
    ...listedTokensFor(chain.id).map((token) => ({
      id: `${String(chain.id)}:${token.address}`,
      chainId: chain.id,
      chainName: chain.name,
      symbol: token.symbol,
      name: token.name,
      address: token.address,
      native: false,
      testnet: chain.viem.testnet === true,
    })),
  ]);
}

export function receiveNote(asset: ReceiveAsset): string {
  return asset.testnet
    ? copy.receive.testNote(asset.symbol, asset.chainName)
    : copy.receive.mainNote(asset.chainName);
}

export const receiveSections: readonly SheetSection[] = [
  { id: 'popular', title: assetSheetCopy.sections.popular },
  { id: 'all', title: assetSheetCopy.sections.all },
];

/** The drawer's rows: each network's coin under Popular, the listed tokens under All assets. */
export function receiveRows(assets: readonly ReceiveAsset[]): SheetRow[] {
  return assets.map((asset) => ({
    id: asset.id,
    chainId: asset.chainId,
    chainName: asset.chainName,
    symbol: asset.symbol,
    name: asset.name,
    address: asset.address,
    section: asset.native ? 'popular' : 'all',
  }));
}
