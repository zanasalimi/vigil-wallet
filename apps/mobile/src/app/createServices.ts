// Hermes has no global crypto; the clipboard guard needs random bytes before the WalletConnect
// client, which brings its own, has loaded.
import 'react-native-get-random-values';
import { createClipboardGuard } from '../address/clipboard';
import Constants from 'expo-constants';

import { createBackend } from '../api/backend';
import { readBackendConfig } from '../api/config';
import { nativeProtection } from '../api/nativeProtection';
import { coreRevokeBuilder } from '../approvals/coreRevoke';
import { createChainAccess } from '../rpc/access';
import { createReader } from '../rpc/viemReader';
import type { Shell, ShellSession } from '../shell/controller';
import type { Vault } from '../vault/vault';
import { createStore } from '../store/store';
import type { PriceSnapshot } from '../prices/prices';
import type { TransactionSigner } from '../signing/signer';
import type { ConnectivityState, WalletServices } from '../wallet/services';
import type { WalletConnectGateway } from '../walletconnect/gateway';
import { bundledPhishingList } from '../walletconnect/bundledPhishing';
import { createPlatform } from './platform';

/** Everything a wallet screen needs that does not belong to one persona. */
export type BaseServices = Omit<WalletServices, 'persona' | 'settings' | 'lifecycle' | 'clipboard'>;

export function createBaseServices(
  signer: TransactionSigner,
  vault: Vault,
  walletConnect: WalletConnectGateway,
): BaseServices {
  const { priceClient, ...backend } = createBackend({
    config: readBackendConfig(Constants.expoConfig?.extra, __DEV__),
    protection: nativeProtection(),
    fetch: (url, init) => fetch(url, init),
    nowSeconds: () => Math.floor(Date.now() / 1000),
    nowMs: Date.now,
    bundledPhishing: bundledPhishingList(),
  });
  return {
    vault,
    access: createChainAccess({
      makeReader: (chain, url) => createReader(chain, url),
      now: Date.now,
    }),
    signer,
    revokeBuilder: coreRevokeBuilder(),
    prices: createStore<PriceSnapshot | null>(null),
    priceClient,
    backend,
    walletConnect,
    connectivity: createStore<ConnectivityState>({ offline: false }),
    platform: createPlatform(),
    nowMs: Date.now,
  };
}

/**
 * The services of one unlocked persona. The prices and connectivity stores are fresh for each
 * unlock, so nothing read under one persona is still in memory under the next.
 */
export function bindSession(
  base: BaseServices,
  session: ShellSession,
  shell: Shell,
): WalletServices {
  return {
    ...base,
    prices: createStore<PriceSnapshot | null>(null),
    connectivity: createStore<ConnectivityState>({ offline: false }),
    lifecycle: {
      lock: () => shell.lock(),
      reset: async () => {
        await shell.erase('pin', 'welcome');
        return shell.phase.get().kind === 'onboarding';
      },
    },
    persona: session.persona,
    settings: session.settings,
    // One guard per unlock: locking drops the session and the guard with it.
    clipboard: createClipboardGuard(crypto.getRandomValues(new Uint8Array(16)), base.nowMs),
  };
}
