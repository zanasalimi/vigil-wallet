import type { ClipboardGuard } from '../address/clipboard';
import type { Address } from 'viem';

import type { ChainAccess, ConnectivitySource } from '../rpc/access';
import type { HistoryRange, HistoryResult, PriceResult, PriceSnapshot } from '../prices/prices';
import type { WalletId, TransactionSigner } from '../signing/signer';
import type { PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import type { RevokeBuilder } from '../approvals/coreRevoke';
import type { LimitBuilder } from '../approvals/limit';
import type { BackendServices } from '../api/backend';
import type { AlertServices } from '../alerts/services';
import type { WalletConnectGateway } from '../walletconnect/gateway';
import type { Vault } from '../vault/vault';
import type { VaultSigner } from '../signing/native';
import type { VaultCore } from '../vaults/core';
import type { BookHandle } from '../vaultbook/bookStore';
import type { PendingNativeCalls } from './native';
import type { WalletSettings } from './settings';

export interface PriceClient {
  list: () => Promise<PriceResult>;
  history: (query: {
    chainId: number;
    token: string | null;
    range: HistoryRange;
  }) => Promise<HistoryResult>;
}

export interface PlatformServices {
  /** Puts text on the clipboard and clears it again after the timeout. */
  copyText: (text: string) => Promise<void>;
  shareText: (text: string) => Promise<void>;
  readText: () => Promise<string>;
  openSystemSettings: () => void;
}

export interface WalletAccount {
  walletId: WalletId;
  address: Address;
  name: string;
  /** False for a wallet that is only watched; left out where every account signs. */
  canSign?: boolean;
}

export interface ConnectivityState {
  /** True once every enabled network failed to answer in the last refresh. */
  offline: boolean;
}

/** Ends the unlocked session: both go through the shell so nothing is left in memory. */
export interface Lifecycle {
  lock: () => Promise<void>;
  /** Erases this phone's wallet after the native PIN check. Resolves false if the user backed out. */
  reset: () => Promise<boolean>;
}

export interface WalletServices {
  vault: Vault;
  lifecycle: Lifecycle;
  access: ChainAccess;
  signer: TransactionSigner;
  /** Builds revoke calls in the core; JavaScript never assembles them. */
  revokeBuilder: RevokeBuilder;
  /** Builds approve(spender, amount) in the core. Unset until the core offers it; Limit then says it cannot. */
  limitBuilder?: LimitBuilder;
  /** Vault planning, calldata and checks, all computed in the core. */
  vaultCore: VaultCore;
  /** The vault requests the native sheet signs; keys never reach JavaScript. */
  vaultSigner: VaultSigner;
  /** 32 random bytes, 0x-prefixed, for a new vault's salt. */
  randomSalt: () => `0x${string}`;
  /**
   * The signer's pairing book as this unlocked session last read it. Per unlock and in memory,
   * so it never reaches the other persona; the vault screens refresh it after every change.
   */
  book: BookHandle;
  persona: Store<PersonaData>;
  settings: Store<WalletSettings>;
  /** Last verified prices, in memory only: they are public, display-only data. */
  prices: Store<PriceSnapshot | null>;
  priceClient: PriceClient;
  backend: BackendServices;
  walletConnect: WalletConnectGateway;
  alerts: AlertServices;
  native: PendingNativeCalls;
  connectivity: Store<ConnectivityState>;
  /** The phone's own connection, as the system reports it. */
  device: ConnectivitySource;
  platform: PlatformServices;
  /** Addresses Vigil copied and pasted, in memory for this unlocked session only. */
  clipboard: ClipboardGuard;
  nowMs: () => number;
}
