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
  // A slow check is not a down server when a signed answer just came back; a server that says
  // it is failing is believed either way.
  const answered = result?.kind !== 'fail' && backend.answeredRecently();
  if (result !== null) return result.kind === 'ok' || answered ? 'reachable' : 'unreachable';
  if (phase === 'stuck' || phase === 'timeout') return answered ? 'reachable' : 'unreachable';
  return 'checking';
}
