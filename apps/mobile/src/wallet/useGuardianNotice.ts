import { useEffect, useState } from 'react';

import type { WalletsChanged } from '../../modules/signer';
import { markGuardianNoticeSeen } from '../store/persona';
import { useWallet } from './context';

export interface GuardianNotice {
  name: string;
  /** Apps that were connected to the wallet were disconnected with it. */
  sessionsEnded: boolean;
}

/**
 * A wallet that becomes the key guarding a vault leaves the list. Its connected apps end on the spot, and
 * the person is told once, in the persona's own sealed store, so the notice never repeats on a later unlock.
 */
export function useGuardianNotice(dropped: WalletsChanged['dropped']): {
  notice: GuardianNotice | null;
  dismiss: () => void;
} {
  const { persona, walletConnect } = useWallet();
  const [notice, setNotice] = useState<GuardianNotice | null>(null);

  useEffect(() => {
    if (dropped.length === 0) return;
    const bound = walletConnect
      .sessions()
      .filter((session) => dropped.some((entry) => entry.id === session.walletId));
    for (const entry of dropped) {
      void walletConnect.endSessionsFor(entry.id).catch(() => undefined);
    }
    const unseen = dropped.find((entry) => !persona.get().guardianNoticeSeen.includes(entry.id));
    if (unseen === undefined) return;
    persona.set((data) => markGuardianNoticeSeen(data, unseen.id));
    setNotice({ name: unseen.name, sessionsEnded: bound.length > 0 });
  }, [dropped, persona, walletConnect]);

  return {
    notice,
    dismiss: () => {
      setNotice(null);
    },
  };
}
