import { usePathname } from 'expo-router';
import { useEffect } from 'react';

import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import { useNav } from './useNav';
import { stackToRestore } from './stack';
import type { StackTracker } from './stackTracker';

/**
 * Lives inside the unlocked wallet: it follows the open screens for the next lock and, once, puts
 * back the stack the unlocking persona saved last time.
 */
export function StackKeeper({ tracker }: { tracker: StackTracker }) {
  const pathname = usePathname();
  const nav = useNav();
  const { persona } = useWallet();
  const saved = useStore(persona, (data) => data.stack);

  useEffect(() => {
    tracker.clear();
    const restored = stackToRestore(saved);
    if (restored.length > 1) nav.resetTo(restored);
    // Only on the first render after an unlock: later changes of the saved stack are not restores.
  }, []);

  useEffect(() => {
    tracker.visit(pathname);
  }, [pathname, tracker]);

  return null;
}
