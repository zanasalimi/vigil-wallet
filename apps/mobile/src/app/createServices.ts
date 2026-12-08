import Constants from 'expo-constants';

import { createBackend } from '../api/backend';
import { readBackendConfig } from '../api/config';
import { nativeProtection } from '../api/nativeProtection';
import { createChainAccess } from '../rpc/access';
import { createReader } from '../rpc/viemReader';
import type { TransactionSigner } from '../signing/signer';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { defaultSettings } from '../wallet/settings';
import type { ConnectivityState, WalletServices } from '../wallet/services';
import type { PriceSnapshot } from '../prices/prices';
import { createWalletConnectGateway } from '../walletconnect/gateway';
import { PhishingList } from '../walletconnect/phishing';
import { createPlatform } from './platform';

// The native signer module is not part of this build yet. Until it is, the wallet shows
// no accounts and every signing request ends in "unavailable" rather than pretending to sign.
const absentSigner: TransactionSigner = {
  accounts: () => Promise.resolve([]),
  requestSignature: () => Promise.resolve({ kind: 'unavailable' }),
};

export function createServices(signer: TransactionSigner = absentSigner): WalletServices {
  // No lists are bundled with the app yet, so until the first sync the phishing check reports
  // them as unavailable rather than as clear.
  const { priceClient, ...backend } = createBackend({
    config: readBackendConfig(Constants.expoConfig?.extra, __DEV__),
    protection: nativeProtection(),
    fetch: (url, init) => fetch(url, init),
    nowSeconds: () => Math.floor(Date.now() / 1000),
    nowMs: Date.now,
    bundledPhishing: PhishingList.empty(),
  });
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
    backend,
    walletConnect: createWalletConnectGateway(),
    connectivity: createStore<ConnectivityState>({ offline: false }),
    platform: createPlatform(),
    nowMs: Date.now,
  };
}
