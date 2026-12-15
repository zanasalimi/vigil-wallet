import { chainById, nativeInfo } from '../chains/chains';
import type { VaultNetwork } from './types';

/** The one network vaults run on while the contracts are only deployed for the demo. */
export const vaultChainId = 84532;

export function vaultNetwork(): VaultNetwork {
  const chain = chainById(vaultChainId);
  const native = nativeInfo(chain);
  return {
    name: chain.name,
    test: chain.mode === 'testnet',
    symbol: native.symbol,
    decimals: native.decimals,
  };
}
