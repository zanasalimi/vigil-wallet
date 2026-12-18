import type { ChainAccess, ConnectivitySource } from '../../src/rpc/access';
import type { ChainReader } from '../../src/rpc/reader';
import { createStore } from '../../src/store/store';
import { emptyPersona } from '../../src/store/persona';
import { defaultSettings } from '../../src/wallet/settings';
import type { PriceSnapshot } from '../../src/prices/prices';
import type { ConnectivityState, PriceClient, WalletServices } from '../../src/wallet/services';
import type { SignerAccount, WalletId } from '../../src/signing/signer';
import { createClipboardGuard } from '../../src/address/clipboard';
import { noPendingNative } from '../../src/wallet/native';
import { createAlertServices } from '../../src/alerts/services';
import { createBackend } from '../../src/api/backend';
import { createWalletConnectGateway } from '../../src/walletconnect/gateway';
import { PhishingList } from '../../src/walletconnect/phishing';
import { fakeMatcher } from './matcher';
import { fakeSigner } from './signer';
import { fakeVault } from './vault';

import type { VaultCore } from '../../src/vaults/core';
import { createBookHandle } from '../../src/vaultbook/bookStore';
import type { VaultSigner } from '../../src/signing/native';

export const unavailableVaultCore: VaultCore = {
  plan: () => ({ ok: false, reason: 'internal' }),
  readCalls: () => [],
  verify: () => ({ kind: 'error' }),
  queueCall: () => null,
  executeCall: () => null,
  skipExpiredCall: () => null,
  itemHash: () => null,
  cancelCall: () => null,
  execCall: () => null,
  replaceGuardianMatching: () => null,
  guardianGasFloor: () => null,
  movedVault: () => null,
  movedConfig: () => null,
};

export const unavailableVaultSigner: VaultSigner = {
  signSafeTx: () => Promise.resolve({ kind: 'unavailable' }),
  signReplaceGuardian: () => Promise.resolve({ kind: 'unavailable' }),
  createVault: () => Promise.resolve({ kind: 'unavailable' }),
};

export const testAccount: SignerAccount = {
  walletId: 0 as WalletId,
  address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  name: 'Main',
  kind: 'derived',
  ownsVault: false,
  accountIndex: 0,
};

const unavailablePrices: PriceClient = {
  list: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
  history: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
};

/** A backend that is not configured: every call reads as unavailable and nothing is sent. */
export function absentBackend() {
  return createBackend({
    config: null,
    protection: {
      canonicalRequest: () => {
        throw new Error('not used');
      },
      solvePow: () => Promise.reject(new Error('not used')),
      verify: () => {
        throw new Error('not used');
      },
    },
    fetch: () => Promise.reject(new Error('not used')),
    nowSeconds: () => 0,
    nowMs: () => 0,
    bundledPhishing: PhishingList.empty(),
  });
}

/** Access that hands the same readers to every chain. */
export function accessWith(readers: readonly ChainReader[]): ChainAccess {
  return {
    signingPair: () => {
      const [first, second] = readers;
      return first === undefined || second === undefined ? null : [first, second];
    },
    display: (_chain, count) => readers.slice(0, count),
    ensPair: () => {
      const [first, second] = readers;
      return first === undefined || second === undefined ? null : [first, second];
    },
    allDown: () => readers.length === 0,
    setUserUrls: () => undefined,
    probeChainId: (chain) => Promise.resolve({ chainId: chain.id, block: 24_881_302n }),
  };
}

export function testServices(overrides: Partial<WalletServices> = {}): WalletServices & {
  clock: { now: number };
  copied: string[];
  shared: string[];
} {
  const clock = { now: 1_800_000_000_000 };
  const copied: string[] = [];
  const shared: string[] = [];
  const vault = overrides.vault ?? fakeVault();
  return {
    vault,
    book: createBookHandle(vault),
    lifecycle: { lock: () => Promise.resolve(), reset: () => Promise.resolve(true) },
    access: accessWith([]),
    signer: fakeSigner({ kind: 'unavailable' }, [testAccount]),
    revokeBuilder: { build: () => null, invalidatePermits: () => null },
    vaultCore: unavailableVaultCore,
    vaultSigner: unavailableVaultSigner,
    randomSalt: () => `0x${'09'.repeat(32)}`,
    persona: createStore(emptyPersona),
    settings: createStore(defaultSettings),
    prices: createStore<PriceSnapshot | null>(null),
    priceClient: unavailablePrices,
    backend: absentBackend(),
    walletConnect: createWalletConnectGateway(),
    alerts: createAlertServices({ matcher: fakeMatcher }),
    native: noPendingNative,
    connectivity: createStore<ConnectivityState>({ offline: false }),
    device: { subscribe: () => () => undefined },
    platform: {
      copyText: (text) => {
        copied.push(text);
        return Promise.resolve();
      },
      shareText: (text) => {
        shared.push(text);
        return Promise.resolve();
      },
      readText: () => Promise.resolve(''),
      openSystemSettings: () => undefined,
    },
    clipboard: createClipboardGuard(() => clock.now),
    nowMs: () => clock.now,
    clock,
    copied,
    shared,
    ...overrides,
  };
}

/** A device connection the test flips by hand. It reports its state to each new listener, as the system does. */
export function controllableDevice(online = true): ConnectivitySource & {
  set(next: boolean): void;
} {
  const listeners = new Set<(online: boolean) => void>();
  let current = online;
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      listener(current);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (next) => {
      current = next;
      for (const listener of listeners) listener(next);
    },
  };
}
