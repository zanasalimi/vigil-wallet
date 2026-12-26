import type { Hex } from 'viem';

import type { BackendServices } from '../api/backend';
import type { ChainAccess } from '../rpc/access';
import type { VaultSigner } from '../signing/native';
import type { TransactionSigner } from '../signing/signer';
import type { PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import type { VaultCore } from '../vaults/core';
import type { Vault } from '../vault/vault';
import type { BookHandle } from './bookStore';

/** What the vault service needs from the unlocked wallet, plus the clocks and timers tests replace. */
export interface AdapterDeps {
  vault: Vault;
  book: BookHandle;
  persona: Store<PersonaData>;
  access: ChainAccess;
  vaultCore: VaultCore;
  vaultSigner: VaultSigner;
  signer: TransactionSigner;
  backend: Pick<BackendServices, 'verdict' | 'risk' | 'vaultQueue' | 'vaultWatch'>;
  /** 32 random bytes, 0x-prefixed, for a new vault's salt. */
  randomSalt: () => Hex;
  nowMs: () => number;
  /** Pause between reads and receipt checks; a real timer unless a test replaces it. */
  sleep?: (ms: number) => Promise<void>;
  /** Order of the slot reads; a secure shuffle unless a test fixes it. */
  random?: () => number;
  /** How often the open tab looks again. A real interval unless a test replaces it. */
  every?: (run: () => void, ms: number) => () => void;
  /** This phone's own label for the other side of a pairing. */
  label?: () => string;
}

export function sleeper(deps: Pick<AdapterDeps, 'sleep'>): (ms: number) => Promise<void> {
  return (
    deps.sleep ??
    ((ms) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }))
  );
}
