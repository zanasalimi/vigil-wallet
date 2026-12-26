import { getAddress, isAddress } from 'viem';

import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { setTokenChoice, type PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import { findListedToken } from '../tokens/lists';
import type { TokenGateway } from './requests';

export interface TokenGatewayDeps {
  access: ChainAccess;
  persona: Store<PersonaData>;
}

/** What `wallet_watchAsset` asks the wallet: the contract's own metadata, the lists, the choice. */
export function createTokenGateway({ access, persona }: TokenGatewayDeps): TokenGateway {
  return {
    async onChainInfo(chainId, address) {
      if (!isAddress(address, { strict: false })) return null;
      let readers;
      try {
        readers = access.display(chainById(chainId), 2);
      } catch {
        return null;
      }
      for (const reader of readers) {
        try {
          const metadata = await reader.tokenMetadata(getAddress(address));
          if (metadata !== null) {
            return { symbol: metadata.symbol, name: metadata.name, decimals: metadata.decimals };
          }
        } catch {
          // The next endpoint may answer; if none does, it reads as "not a token".
        }
      }
      return null;
    },
    listedToken(chainId, address) {
      const listed = findListedToken(chainId, address);
      return Promise.resolve(listed === undefined ? null : { symbol: listed.symbol });
    },
    add(chainId, address, hidden) {
      persona.set((data) => setTokenChoice(data, chainId, address, hidden ? 'hidden' : 'shown'));
      return Promise.resolve();
    },
  };
}
