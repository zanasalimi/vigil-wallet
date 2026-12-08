import type { Address } from 'viem';

import type { ChainAccess } from '../rpc/access';
import type { HistoryRange, HistoryResult, PriceResult, PriceSnapshot } from '../prices/prices';
import type { SignerRef, TransactionSigner } from '../signing/signer';
import type { PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import type { BackendServices } from '../api/backend';
import type { WalletConnectGateway } from '../walletconnect/gateway';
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
  signer: SignerRef;
  address: Address;
  name: string;
}

export interface ConnectivityState {
  /** True once every enabled network failed to answer in the last refresh. */
  offline: boolean;
}

export interface WalletServices {
  access: ChainAccess;
  signer: TransactionSigner;
  persona: Store<PersonaData>;
  settings: Store<WalletSettings>;
  /** Last verified prices, in memory only: they are public, display-only data. */
  prices: Store<PriceSnapshot | null>;
  priceClient: PriceClient;
  backend: BackendServices;
  walletConnect: WalletConnectGateway;
  connectivity: Store<ConnectivityState>;
  platform: PlatformServices;
  nowMs: () => number;
}
