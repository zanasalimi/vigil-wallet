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
  solvePow(requestHash: ArrayBuffer, difficulty: number): ArrayBuffer;
  /** Returns the verified body or throws. Chain-independent responses only. */
  verify(envelope: ArrayBuffer, requestHash: ArrayBuffer): ArrayBuffer;
}

export interface FetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface SignedRequestDeps {
  origin: string;
  protection: Protection;
  fetch: (url: string, init: RequestInit) => Promise<FetchResponse>;
  nowSeconds: () => number;
}

export interface SignedRequest {
  method: 'GET' | 'POST';
  path: string;
  /** JSON text for a POST. */
  body?: string;
}

export type SignedResult =
  | { ok: true; body: Uint8Array }
  | { ok: false; reason: 'offline' | 'rate-limited' | 'unavailable' | 'rejected' | 'unverified' };

const defaultDifficulty = 20;
const maxDifficulty = 24;
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function base64Url(bytes: Uint8Array): string {
  let out = '';
  for (let at = 0; at < bytes.length; at += 3) {
    const chunk = ((bytes[at] ?? 0) << 16) | ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0);
    const remaining = bytes.length - at;
    out += alphabet.charAt((chunk >> 18) & 63) + alphabet.charAt((chunk >> 12) & 63);
    if (remaining > 1) out += alphabet.charAt((chunk >> 6) & 63);
    if (remaining > 2) out += alphabet.charAt(chunk & 63);
  }
  return out;
}

function clampDifficulty(announced: string | null): number {
  const parsed = announced === null ? defaultDifficulty : Number.parseInt(announced, 10);
  return Number.isInteger(parsed) && parsed > 0
    ? Math.min(parsed, maxDifficulty)
    : defaultDifficulty;
}

/**
 * One request to the Vigil API with the contract's protection headers. The reply is trusted
 * only after the native core verifies its signature against the pinned key; anything that
 * does not verify is reported as such and carries no data.
 */
export async function signedRequest(
  deps: SignedRequestDeps,
  request: SignedRequest,
): Promise<SignedResult> {
  const bodyBytes = new TextEncoder().encode(request.body ?? '');
  const timestamp = deps.nowSeconds();
  let difficulty = defaultDifficulty;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const canonical = deps.protection.canonicalRequest({
      origin: deps.origin,
      method: request.method,
      path: request.path,
      query: '',
      timestamp: BigInt(timestamp),
      body: bodyBytes.buffer.slice(0),
    });
    const pow = deps.protection.solvePow(canonical.requestHash, difficulty);
    const headers: Record<string, string> = {
      'Vigil-Timestamp': String(timestamp),
      'Vigil-Nonce': canonical.nonce,
      'Vigil-Pow': base64Url(new Uint8Array(pow)),
      ...(request.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    };

    let response: FetchResponse;
    try {
      response = await deps.fetch(`${deps.origin}${request.path}`, {
        method: request.method,
        headers,
        redirect: 'error',
        ...(request.method === 'POST' ? { body: request.body ?? '' } : {}),
      });
    } catch {
      return { ok: false, reason: 'offline' };
    }

    if (response.status === 401 && attempt === 0) {
      const announced = clampDifficulty(response.headers.get('vigil-pow-difficulty'));
      if (announced > difficulty) {
        difficulty = announced;
        continue;
      }
    }
    if (response.status === 429) return { ok: false, reason: 'rate-limited' };
    if (response.status >= 500) return { ok: false, reason: 'unavailable' };
    if (response.status !== 200) return { ok: false, reason: 'rejected' };

    try {
      const verified = deps.protection.verify(await response.arrayBuffer(), canonical.requestHash);
      return { ok: true, body: new Uint8Array(verified) };
    } catch {
      return { ok: false, reason: 'unverified' };
    }
  }
  return { ok: false, reason: 'rejected' };
}
