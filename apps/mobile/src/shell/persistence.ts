import { encodeDocument, type SessionDocument } from '../store/document';
import type { PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import type { WalletSettings } from '../wallet/settings';

export interface SessionStores {
  persona: Store<PersonaData>;
  settings: Store<WalletSettings>;
  /** Writes pending changes now and resolves once the native store holds them. */
  flush(): Promise<void>;
  /** Stops all writes. Called after the last flush, when the wallet locks. */
  dispose(): void;
}

const defaultDelayMs = 300;

/**
 * The persona and the shared settings live in one sealed document. Changes are coalesced
 * and written in order; nothing is written while locked because the stores are disposed.
 */
export function createSessionStores(
  opened: SessionDocument,
  seal: (encoded: string) => Promise<void>,
  onError: (error: unknown) => void,
  delayMs: number = defaultDelayMs,
): SessionStores {
  let dirty = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;

  const persona = createStore(opened.persona, () => {
    changed();
  });
  const settings = createStore(opened.settings, () => {
    changed();
  });

  // One seal at a time: a slow native write must not pile up a queue of full-document
  // snapshots. Changes made meanwhile stay dirty and the loop writes the latest state once.
  function write(): Promise<void> {
    if (running !== null) return running;
    if (disposed || !dirty) return Promise.resolve();
    running = drain().finally(() => {
      running = null;
    });
    return running;
  }

  async function drain(): Promise<void> {
    while (dirty && !disposed) {
      dirty = false;
      const encoded = encodeDocument({ persona: persona.get(), settings: settings.get() });
      try {
        await seal(encoded);
      } catch (error) {
        // The change is still unsaved, so the next flush writes it again.
        dirty = true;
        onError(error);
        return;
      }
    }
  }

  function changed(): void {
    if (disposed) return;
    dirty = true;
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      void write();
    }, delayMs);
  }

  return {
    persona,
    settings,
    flush() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      return write();
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
