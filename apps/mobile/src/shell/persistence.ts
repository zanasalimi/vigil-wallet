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
  let tail: Promise<void> = Promise.resolve();

  const persona = createStore(opened.persona, () => {
    changed();
  });
  const settings = createStore(opened.settings, () => {
    changed();
  });

  function write(): Promise<void> {
    if (disposed || !dirty) return tail;
    dirty = false;
    const encoded = encodeDocument({ persona: persona.get(), settings: settings.get() });
    tail = tail.then(() =>
      seal(encoded).catch((error: unknown) => {
        // The change is still unsaved, so the next flush writes it again.
        dirty = true;
        onError(error);
      }),
    );
    return tail;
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
