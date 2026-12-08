import { base64Url } from './encoding';

/** What a response must be bound to before the core accepts it. */
export type Binding =
  { kind: 'chain-independent' } | { kind: 'chain'; chainId: bigint; minBlock: bigint };

/** The request protection and response check the native core provides (contracts.md). */
export interface Protection {
  canonicalRequest(parts: {
    origin: string;
    method: string;
    path: string;
    query: string;
    timestamp: bigint;
    body: ArrayBuffer;
  }): { requestHash: ArrayBuffer; nonce: string };
  /** Async because the search can take seconds at high difficulty; see the adapter. */
  solvePow(requestHash: ArrayBuffer, difficulty: number): Promise<ArrayBuffer>;
  /** Returns the verified body or throws. */
  verify(envelope: ArrayBuffer, requestHash: ArrayBuffer, binding: Binding): ArrayBuffer;
}

export interface FetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface SenderDeps {
  origin: string;
  protection: Protection;
  fetch: (url: string, init: RequestInit) => Promise<FetchResponse>;
  nowSeconds: () => number;
}

export interface SignedRequest {
  method: 'GET' | 'POST';
  path: string;
  /** Raw query without the question mark. */
  query?: string;
  /** JSON text for a POST. */
  body?: string;
  binding?: Binding;
  timeoutMs?: number;
}

export type SignedFailure =
  | 'offline'
  | 'timeout'
  | 'rate-limited'
  /** The server is down, or the request could not be protected on this device. */
  | 'unavailable'
  | 'rejected'
  /** A cursor older than the feed's retention; the caller starts again without it. */
  | 'gone'
  | 'unverified';

export type SignedResult =
  | {
      ok: true;
      /** The verified body, safe to parse. */
      body: Uint8Array;
      /** The response exactly as received, for the native verifier to check again. */
      envelope: Uint8Array;
      requestHash: Uint8Array;
    }
  | { ok: false; reason: SignedFailure };

export type Send = (request: SignedRequest) => Promise<SignedResult>;

const defaultDifficulty = 20;
const maxDifficulty = 24;
const defaultTimeoutMs = 10_000;
// The core refuses larger envelopes, so reading more would only waste memory.
const maxEnvelopeBytes = 1_048_576;

function announcedDifficulty(header: string | null): number {
  const parsed = header === null ? defaultDifficulty : Number.parseInt(header, 10);
  return Number.isInteger(parsed) && parsed > 0
    ? Math.min(parsed, maxDifficulty)
    : defaultDifficulty;
}

function errorCode(body: ArrayBuffer): string | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
    const error = (parsed as { error?: { code?: unknown } } | null)?.error;
    return typeof error?.code === 'string' ? error.code : null;
  } catch {
    return null;
  }
}

/**
 * Builds the function every endpoint sends through: contract headers on the way out, and a
 * reply trusted only after the native core verifies its signature against the pinned key.
 * Anything that does not verify is reported as such and carries no data. Nothing here logs
 * or keeps a request or response.
 */
export function createSender(deps: SenderDeps): Send {
  // Seconds to add to the device clock, learned only from a clock_skew reply and kept for
  // the session. The response checks keep using the system clock.
  let clockOffset = 0;

  return async (request) => {
    const bodyBytes = new TextEncoder().encode(request.body ?? '');
    const query = request.query ?? '';
    let difficulty = defaultDifficulty;
    let retriedDifficulty = false;
    let retriedClock = false;

    for (;;) {
      const timestamp = deps.nowSeconds() + clockOffset;
      let canonical: ReturnType<Protection['canonicalRequest']>;
      let pow: ArrayBuffer;
      try {
        canonical = deps.protection.canonicalRequest({
          origin: deps.origin,
          method: request.method,
          path: request.path,
          query,
          timestamp: BigInt(timestamp),
          body: bodyBytes.buffer.slice(0),
        });
        pow = await deps.protection.solvePow(canonical.requestHash, difficulty);
      } catch {
        return { ok: false, reason: 'unavailable' };
      }
      const headers: Record<string, string> = {
        'Vigil-Timestamp': String(timestamp),
        'Vigil-Nonce': canonical.nonce,
        'Vigil-Pow': base64Url(new Uint8Array(pow)),
        ...(request.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      };

      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, request.timeoutMs ?? defaultTimeoutMs);
      let status: number;
      let responseHeaders: FetchResponse['headers'];
      let received: ArrayBuffer;
      try {
        const response = await deps.fetch(
          `${deps.origin}${request.path}${query === '' ? '' : `?${query}`}`,
          {
            method: request.method,
            headers,
            redirect: 'error',
            signal: controller.signal,
            ...(request.method === 'POST' ? { body: request.body ?? '' } : {}),
          },
        );
        status = response.status;
        responseHeaders = response.headers;
        received = await response.arrayBuffer();
      } catch {
        return { ok: false, reason: controller.signal.aborted ? 'timeout' : 'offline' };
      } finally {
        clearTimeout(timer);
      }

      if (status === 401) {
        const code = errorCode(received);
        if (code === 'pow_insufficient' && !retriedDifficulty) {
          const announced = announcedDifficulty(responseHeaders.get('vigil-pow-difficulty'));
          if (announced > difficulty) {
            difficulty = announced;
            retriedDifficulty = true;
            continue;
          }
        }
        if (code === 'clock_skew' && !retriedClock) {
          const date = responseHeaders.get('date');
          const server = date === null ? Number.NaN : Date.parse(date) / 1000;
          if (!Number.isNaN(server)) {
            clockOffset = Math.round(server) - deps.nowSeconds();
            retriedClock = true;
            continue;
          }
        }
        return { ok: false, reason: 'rejected' };
      }
      if (status === 429) return { ok: false, reason: 'rate-limited' };
      if (status === 410) return { ok: false, reason: 'gone' };
      if (status >= 500) return { ok: false, reason: 'unavailable' };
      if (status !== 200) return { ok: false, reason: 'rejected' };
      if (received.byteLength > maxEnvelopeBytes) return { ok: false, reason: 'unverified' };

      try {
        const verified = deps.protection.verify(
          received,
          canonical.requestHash,
          request.binding ?? { kind: 'chain-independent' },
        );
        return {
          ok: true,
          body: new Uint8Array(verified),
          envelope: new Uint8Array(received),
          requestHash: new Uint8Array(canonical.requestHash),
        };
      } catch {
        return { ok: false, reason: 'unverified' };
      }
    }
  };
}
