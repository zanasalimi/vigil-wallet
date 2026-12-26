import { guardianWordsCalls } from '../guardian/words';
import { nativeCallsFrom } from '../wallet/native';
import {
  nativeFilterPort,
  nativeInstallStorage,
  type NativeInstall,
} from '../alerts/installNative';
import { coreMatcher } from '../alerts/coreMatch';
import { createAlertServices } from '../alerts/services';
import { createClipboardGuard } from '../address/clipboard';
import Constants from 'expo-constants';

import { createBackend } from '../api/backend';
import { readBackendConfig } from '../api/config';
import { nativeProtection } from '../api/nativeProtection';
import { coreLimitBuilder, coreRevokeBuilder } from '../approvals/coreRevoke';
import { supportedChains } from '../chains/chains';
import { rpcUrlsByChain, type PersonaData } from '../store/persona';
import { createChainAccess, type ChainAccess } from '../rpc/access';
import { readLocalNodes } from '../rpc/localNode';
import { netInfoConnectivity } from '../rpc/netInfoConnectivity';
import { createReader } from '../rpc/viemReader';
import type { Shell, ShellSession } from '../shell/controller';
import type { Vault } from '../vault/vault';
import { createStore, type Store } from '../store/store';
import type { PriceSnapshot } from '../prices/prices';
import type { NativeSigning } from '../signing/native';
import { coreVault } from '../vaults/core';
import { verifyRecoveryCandidate } from '../vaults/recovery';
import { createBookHandle } from '../vaultbook/bookStore';
import { toHex } from 'viem';
import type { ConnectivityState, WalletServices } from '../wallet/services';
import type { WalletConnectGateway } from '../walletconnect/gateway';
import { bundledPhishingList } from '../walletconnect/bundledPhishing';
import { createDeviceNotifications } from '../push/device';
import { createPlatform } from './platform';

function randomSalt32(): `0x${string}` {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** Everything a wallet screen needs that does not belong to one persona. */
export type BaseServices = Omit<
  WalletServices,
  'persona' | 'settings' | 'lifecycle' | 'clipboard' | 'book'
>;

export function createBaseServices(
  signer: NativeSigning,
  vault: Vault,
  walletConnect: WalletConnectGateway,
  install: NativeInstall,
): BaseServices {
  const { priceClient, ...backend } = createBackend({
    config: readBackendConfig(Constants.expoConfig?.extra, __DEV__),
    protection: nativeProtection(),
    fetch: (url, init) => fetch(url, init),
    nowSeconds: () => Math.floor(Date.now() / 1000),
    nowMs: Date.now,
    bundledPhishing: bundledPhishingList(),
  });
  const access = createChainAccess({
    makeReader: (chain, url) => createReader(chain, url),
    now: Date.now,
    connectivity: netInfoConnectivity,
    builtInUrls: readLocalNodes(Constants.expoConfig?.extra, __DEV__),
  });
  const vaultCore = coreVault();
  const alerts = createAlertServices({
    matcher: coreMatcher(),
    ...createDeviceNotifications(),
    storage: nativeInstallStorage(install),
    filter: nativeFilterPort(install),
  });
  return {
    vault,
    access,
    signer,
    revokeBuilder: coreRevokeBuilder(),
    limitBuilder: coreLimitBuilder(),
    vaultCore,
    vaultSigner: signer,
    randomSalt: randomSalt32,
    prices: createStore<PriceSnapshot | null>(null),
    priceClient,
    backend: { ...backend, flags: alerts.feed.observe(backend.flags) },
    walletConnect,
    alerts,
    native: nativeCallsFrom(
      install,
      (candidate, account) =>
        verifyRecoveryCandidate(
          {
            access,
            vaultCore,
            chainFor: (id) => supportedChains.find((chain) => chain.id === id) ?? null,
          },
          candidate,
          account,
        ),
      guardianWordsCalls(vault),
    ),
    connectivity: createStore<ConnectivityState>({ offline: false }),
    device: netInfoConnectivity,
    platform: createPlatform(),
    nowMs: Date.now,
  };
}

/**
 * Keeps the node pools on one persona's own nodes while its session is open. The returned stop
 * takes them out again, so they are never asked on behalf of the other persona.
 */
export function followOwnNodes(access: ChainAccess, persona: Store<PersonaData>): () => void {
  const apply = () => {
    access.setUserUrls(rpcUrlsByChain(persona.get()));
  };
  apply();
  const stop = persona.subscribe(apply);
  return () => {
    stop();
    access.setUserUrls({});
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
  // The own node address belongs to the unlocked persona, and it must be in the pools before the
  // first screen reads. `followOwnNodes` then keeps it there until the session closes.
  base.access.setUserUrls(rpcUrlsByChain(session.persona.get()));
  return {
    ...base,
    prices: createStore<PriceSnapshot | null>(null),
    connectivity: createStore<ConnectivityState>({ offline: false }),
    book: createBookHandle(base.vault),
    lifecycle: {
      lock: () => shell.lock(),
      reset: async () => {
        await shell.erase('password', 'welcome');
        return shell.phase.get().kind === 'onboarding';
      },
    },
    persona: session.persona,
    settings: session.settings,
    // One guard per unlock: locking drops the session and the guard with it.
    clipboard: createClipboardGuard(base.nowMs),
  };
}
