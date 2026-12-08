import { createChainAccess } from '../rpc/access';
import { createReader } from '../rpc/viemReader';
import type { TransactionSigner } from '../signing/signer';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { defaultSettings } from '../wallet/settings';
import type { ConnectivityState, PriceClient, WalletServices } from '../wallet/services';
import type { PriceSnapshot } from '../prices/prices';
import { createPlatform } from './platform';

// The native signer module is not part of this build yet. Until it is, the wallet shows
// no accounts and every signing request ends in "unavailable" rather than pretending to sign.
const absentSigner: TransactionSigner = {
  accounts: () => Promise.resolve([]),
  requestSignature: () => Promise.resolve({ kind: 'unavailable' }),
};

// The core library does not expose request hashing and proof of work to the app yet, so no
// signed request can be built. Prices then read as unavailable and Home hides fiat values.
const priceClient: PriceClient = {
  list: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
  history: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
};

export function createServices(signer: TransactionSigner = absentSigner): WalletServices {
  return {
    access: createChainAccess({
      makeReader: (chain, url) => createReader(chain, url),
      now: Date.now,
    }),
    signer,
    persona: createStore(emptyPersona),
    settings: createStore(defaultSettings),
    prices: createStore<PriceSnapshot | null>(null),
    priceClient,
    connectivity: createStore<ConnectivityState>({ offline: false }),
    platform: createPlatform(),
    nowMs: Date.now,
  };
}
