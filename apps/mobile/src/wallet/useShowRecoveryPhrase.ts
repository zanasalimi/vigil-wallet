import { useCallback } from 'react';

import { markPhraseChecked } from '../store/persona';
import { useWallet } from './context';

/** Opens the native phrase view and records the check only when the native side reports a pass. */
export function useShowRecoveryPhrase(): () => void {
  const { vault, persona, nowMs } = useWallet();
  return useCallback(() => {
    void vault.showRecoveryPhrase().then((result) => {
      if (result !== 'checked') return;
      persona.set((data) => ({ ...data, backup: markPhraseChecked(data.backup, nowMs()) }));
    });
  }, [vault, persona, nowMs]);
}
