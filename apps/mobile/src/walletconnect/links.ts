const maxUriChars = 2048;

/**
 * The pairing code in a link a dapp opened on this phone: `vigil://wc?uri=<code>` or the bare
 * `wc:` code. Anything else, including a code the parser would refuse later, is null here so
 * the link goes nowhere.
 */
export function pairingUriFromLink(link: string): string | null {
  let candidate: string;
  if (link.startsWith('wc:')) {
    candidate = link;
  } else {
    const match = /^vigil:\/\/wc\?(.*)$/i.exec(link);
    if (match?.[1] === undefined) return null;
    const first = match[1].split('&').find((part) => part.startsWith('uri='));
    if (first === undefined) return null;
    try {
      candidate = decodeURIComponent(first.slice('uri='.length));
    } catch {
      return null;
    }
  }
  if (!candidate.startsWith('wc:') || candidate.length > maxUriChars || candidate.length === 3) {
    return null;
  }
  return candidate;
}

export interface LinkInbox {
  put(uri: string): void;
  /** The waiting code, which is then gone. */
  take(): string | null;
  subscribe(listener: () => void): () => void;
}

/**
 * Where an opened link waits when the wallet is locked or still starting. Only the latest
 * code is kept, and it is never written anywhere.
 */
export function createLinkInbox(): LinkInbox {
  let waiting: string | null = null;
  const listeners = new Set<() => void>();
  return {
    put(uri) {
      waiting = uri;
      listeners.forEach((listener) => {
        listener();
      });
    },
    take() {
      const uri = waiting;
      waiting = null;
      return uri;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The one inbox of the app, shared by the link handler and the unlocked wallet. */
export const linkInbox = createLinkInbox();
