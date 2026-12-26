import { useSyncExternalStore } from 'react';

import { checkingStatus, type ProtectionStatus } from './status';

/** Where the status comes from. The core's status function plugs in here. */
export interface ProtectionSource {
  get(): ProtectionStatus;
  subscribe(listener: () => void): () => void;
}

/** A source that holds a value and tells listeners when it changes. */
export function createProtectionSource(
  initial: ProtectionStatus = checkingStatus,
): ProtectionSource & {
  set(next: ProtectionStatus): void;
} {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next) {
      current = next;
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

// Never "protected" before the core has said so: the default is the starting state.
let active: ProtectionSource = createProtectionSource();

export function setProtectionSource(source: ProtectionSource): void {
  active = source;
}

/** The one status every surface reads; none of them computes its own. */
export function useProtectionStatus(): ProtectionStatus {
  return useSyncExternalStore(
    (listener) => active.subscribe(listener),
    () => active.get(),
  );
}

export function currentProtectionSource(): ProtectionSource {
  return active;
}
