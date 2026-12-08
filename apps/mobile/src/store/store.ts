import { useRef, useSyncExternalStore } from 'react';

export interface Store<T> {
  get: () => T;
  set: (next: T | ((previous: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
}

/**
 * A tiny observable value. `onChange` is how a store reaches durable storage: the sealed
 * persona store lives in the native module, so persistence is handed in rather than assumed.
 */
export function createStore<T>(initial: T, onChange?: (value: T) => void): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const resolved = typeof next === 'function' ? (next as (previous: T) => T)(value) : next;
      if (Object.is(resolved, value)) return;
      value = resolved;
      onChange?.(value);
      listeners.forEach((listener) => {
        listener();
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Reads a slice of a store and re-renders only when that slice changes by identity. */
export function useStore<T, S>(store: Store<T>, select: (value: T) => S): S {
  const selectRef = useRef(select);
  selectRef.current = select;
  return useSyncExternalStore(store.subscribe, () => selectRef.current(store.get()));
}
