import { useEffect, useState } from 'react';

import { useSlowOp } from '../components/useSlowOp';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import type { HealthResult } from './health';

export type BackendReading = 'checking' | 'reachable' | 'unreachable' | 'offline';

/**
 * One reading of the server for a row on screen. It asks once, says Checking while it waits and
 * settles on unreachable at the ten second mark of the slow-wait ladder, whatever the answer.
 */
export function useBackendStatus(): BackendReading {
  const { backend, connectivity } = useWallet();
  const offline = useStore(connectivity, (state) => state.offline);
  const [result, setResult] = useState<HealthResult | null>(null);
  const phase = useSlowOp({ running: result === null && !offline });
  useEffect(() => {
    let active = true;
    void backend.health().then((answer) => {
      if (active) setResult(answer);
    });
    return () => {
      active = false;
    };
  }, [backend]);

  if (offline) return 'offline';
  if (result !== null) return result.kind === 'ok' ? 'reachable' : 'unreachable';
  return phase === 'stuck' || phase === 'timeout' ? 'unreachable' : 'checking';
}
