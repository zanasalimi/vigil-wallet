/**
 * What the app asks of the native guardian-words windows. The words are shown, typed and
 * checked inside those windows; this surface carries outcomes only, never a word.
 */
export type GuardianWordsRevealResult = 'checked' | 'done' | 'cancelled' | 'failed';
export type GuardianWordsCheckResult = 'checked' | 'cancelled' | 'failed';

export type GuardianWordsRestoreResult =
  | { status: 'restored' }
  | { status: 'cancelled' }
  | {
      status: 'failed';
      /** `wrong_set` is a valid set that is not this phone's guardian key for the vault. */
      reason: 'invalid_set' | 'wrong_set' | 'already_guarding' | 'internal';
    };

export interface GuardianWordsCalls {
  /** Password and presence first, then the words, then the three-word check. */
  reveal: () => Promise<GuardianWordsRevealResult>;
  /** The same check without showing the words. */
  check: () => Promise<GuardianWordsCheckResult>;
  restore: () => Promise<GuardianWordsRestoreResult>;
}

export function guardianWordsCalls(vault: {
  showGuardianWords(): Promise<'checked' | 'done' | 'cancelled' | 'failed'>;
  restoreGuardianWords(): Promise<'restored' | 'cancelled' | 'guarding_active' | 'failed'>;
}): GuardianWordsCalls {
  return {
    reveal: () => vault.showGuardianWords(),
    // The signer has no check-only window, so the check is the full showing and only a passed check counts.
    check: async () => {
      const result = await vault.showGuardianWords();
      return result === 'checked' || result === 'cancelled' ? result : 'failed';
    },
    restore: async () => {
      const result = await vault.restoreGuardianWords();
      if (result === 'restored' || result === 'cancelled') return { status: result };
      return {
        status: 'failed',
        reason: result === 'guarding_active' ? 'already_guarding' : 'internal',
      };
    },
  };
}
