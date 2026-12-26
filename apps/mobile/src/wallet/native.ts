import type { Address, Hex } from 'viem';

import type { GuardianWordsCalls } from '../guardian/words';

/** A vault candidate the recovery review found and has not yet shown as a vault. */
export interface VaultCandidate {
  chainId: number;
  safe: Address;
}

/** What the core's vault check says about a candidate on chain. */
export type VaultVerification =
  /**
   * The Safe checks out, but any Safe can be built to include this account as an owner, so
   * `guardian` is what the owner still has to confirm is their own guardian phone.
   */
  | {
      kind: 'verified';
      safe: Address;
      delay: Address;
      canceller: Address;
      guardian: Address;
      /** The other key of the vault. On a restored guardian phone this is the main phone's address. */
      owner: Address;
      cooldownSecs: number;
      /** The raw reads the core accepted, which the signer checks again before it pins the vault. */
      evidence: readonly Hex[];
    }
  | { kind: 'not-a-vault' }
  | { kind: 'unreadable' };

/**
 * Native calls the app uses that the signer module does not expose yet. Each is null in a build
 * that lacks it, and the screens that need one say so instead of guessing.
 */
export interface PendingNativeCalls {
  /** The open slot's decoy account address, derived in the core from its own entropy. */
  decoyAddress: ((accountIndex: number) => Promise<string>) | null;
  /** Reads the candidate from the chain and has the core verify it: `account` is an owner and its Delay is enabled. */
  verifyVault: ((candidate: VaultCandidate, account: Address) => Promise<VaultVerification>) | null;
  /** The native windows that show, check and restore the guardian words. */
  guardianWords: GuardianWordsCalls | null;
}

export const noPendingNative: PendingNativeCalls = {
  decoyAddress: null,
  verifyVault: null,
  guardianWords: null,
};

/** The calls the signer module provides, and the vault check the app builds on the core. */
export function nativeCallsFrom(
  install: { decoyAddress(accountIndex: number): Promise<string> },
  verifyVault: PendingNativeCalls['verifyVault'],
  guardianWords: PendingNativeCalls['guardianWords'] = null,
): PendingNativeCalls {
  return {
    decoyAddress: async (accountIndex) => install.decoyAddress(accountIndex),
    verifyVault,
    guardianWords,
  };
}
