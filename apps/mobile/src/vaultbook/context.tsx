import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { unavailableVaultsService } from './adapter';
import type { VaultsService } from './service';
import type { FailReason, VaultsSnapshot } from './types';

const VaultsContext = createContext<VaultsService>(unavailableVaultsService);

export function VaultsProvider({
  service,
  children,
}: {
  service: VaultsService;
  children: ReactNode;
}) {
  return <VaultsContext.Provider value={service}>{children}</VaultsContext.Provider>;
}

export function useVaultsService(): VaultsService {
  return useContext(VaultsContext);
}

// Opening a vault screen re-reads the chain, which can take many seconds. The last good read is kept
// per service, which lives as long as the unlocked wallet, so a screen can draw it at once.
const lastGood = new WeakMap<VaultsService, VaultsSnapshot>();

export type SnapshotState =
  | { status: 'loading' }
  | { status: 'ready'; snapshot: VaultsSnapshot }
  | { status: 'error'; reason: FailReason; last: VaultsSnapshot | null };

/** The vault lists, re-read whenever a periodic check reports a change. */
export function useVaultsSnapshot(): { state: SnapshotState; reload: () => void } {
  const service = useVaultsService();
  const [state, setState] = useState<SnapshotState>(() => {
    const known = lastGood.get(service);
    return known === undefined ? { status: 'loading' } : { status: 'ready', snapshot: known };
  });
  const last = useRef<VaultsSnapshot | null>(lastGood.get(service) ?? null);
  const load = useCallback(async () => {
    const result = await service.snapshot();
    if (result.ok) {
      last.current = result.value;
      lastGood.set(service, result.value);
      setState({ status: 'ready', snapshot: result.value });
    } else {
      setState({ status: 'error', reason: result.reason, last: last.current });
    }
  }, [service]);
  useEffect(() => {
    void load();
    return service.subscribe(() => {
      void load();
    });
  }, [service, load]);
  const reload = useCallback(() => {
    setState((current) => (current.status === 'error' ? { status: 'loading' } : current));
    void load();
  }, [load]);
  return { state, reload };
}
