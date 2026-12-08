export interface TapInbox {
  put(): void;
  /** Whether a tap is waiting; it is then gone. */
  take(): boolean;
  subscribe(listener: () => void): () => void;
}

/**
 * Where a tapped notification waits while the phone is locked. It holds a flag and nothing
 * else: where the tap leads is decided after unlock from the install mode, never from the push.
 */
export function createTapInbox(): TapInbox {
  let waiting = false;
  const listeners = new Set<() => void>();
  return {
    put() {
      waiting = true;
      listeners.forEach((listener) => {
        listener();
      });
    },
    take() {
      const was = waiting;
      waiting = false;
      return was;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const tapInbox = createTapInbox();
