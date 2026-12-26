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

export interface WaitingLink {
  uri: string;
  receivedAtMs: number;
}

export interface LinkInbox {
  /** `receivedAtMs` is only given when a code goes back after its pairing was cut short. */
  put(uri: string, receivedAtMs?: number): void;
  /** The waiting code, which is then gone. A code past its expiry or its wait limit is dropped. */
  take(): WaitingLink | null;
  /** Whether a usable link is waiting, without taking it. */
  pending(): boolean;
  subscribe(listener: () => void): () => void;
}

/** A link that has waited this long is stale, even if the code itself says it is still valid. */
export const longestLinkWaitMs = 5 * 60_000;

function expiryMsOf(uri: string): number | null {
  const query = uri.split('?')[1];
  if (query === undefined) return null;
  const part = query.split('&').find((item) => item.startsWith('expiryTimestamp='));
  if (part === undefined) return null;
  const seconds = Number(part.slice('expiryTimestamp='.length));
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds * 1000 : null;
}

function usable(link: WaitingLink, current: number): boolean {
  const expiry = expiryMsOf(link.uri);
  if (expiry !== null && current >= expiry) return false;
  return current - link.receivedAtMs <= longestLinkWaitMs;
}

/**
 * Where an opened link waits when the wallet is locked or still starting. Only the latest
 * code is kept. It lives in memory alone and knows nothing of which persona unlocks, so a
 * restart forgets it and either PIN sees the same behaviour.
 */
export function createLinkInbox(now: () => number = Date.now): LinkInbox {
  let waiting: WaitingLink | null = null;
  const listeners = new Set<() => void>();
  return {
    put(uri, receivedAtMs) {
      waiting = { uri, receivedAtMs: receivedAtMs ?? now() };
      listeners.forEach((listener) => {
        listener();
      });
    },
    take() {
      const link = waiting;
      if (link === null) return null;
      waiting = null;
      // Whoever shows that a link is waiting needs to hear that it is gone.
      listeners.forEach((listener) => {
        listener();
      });
      return usable(link, now()) ? link : null;
    },
    pending: () => waiting !== null && usable(waiting, now()),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The one inbox of the app, shared by the link handler and the unlocked wallet. */
export const linkInbox = createLinkInbox();
