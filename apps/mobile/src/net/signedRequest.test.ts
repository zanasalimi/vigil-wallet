import { signedRequest, type Protection } from './signedRequest';

const bytes = (...values: number[]) => new Uint8Array(values).buffer;
const requestHash = bytes(1, 2, 3);

function protection(overrides: Partial<Protection> = {}): Protection {
  return {
    canonicalRequest: () => ({ requestHash, nonce: 'n'.repeat(22) }),
    solvePow: () => bytes(0, 0, 0, 0, 0, 0, 0, 255),
    verify: () => bytes(123),
    ...overrides,
  };
}

function response(status: number, headers: Record<string, string> = {}, body = bytes(9)) {
  return {
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    arrayBuffer: () => Promise.resolve(body),
  };
}

const base = { origin: 'https://api.example', nowSeconds: () => 1_765_188_000 };

describe('signedRequest', () => {
  it('sends the protection headers and returns the verified body', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const result = await signedRequest(
      {
        ...base,
        protection: protection(),
        fetch: (url, init) => {
          calls.push({ url, init });
          return Promise.resolve(response(200));
        },
      },
      { method: 'GET', path: '/v1/prices' },
    );
    expect(result).toEqual({ ok: true, body: new Uint8Array([123]) });
    expect(calls[0]?.url).toBe('https://api.example/v1/prices');
    expect(calls[0]?.init.headers).toEqual({
      'Vigil-Timestamp': '1765188000',
      'Vigil-Nonce': 'n'.repeat(22),
      'Vigil-Pow': 'AAAAAAAAAP8',
    });
  });

  it('posts a JSON body with the content type', async () => {
    let init: RequestInit | undefined;
    await signedRequest(
      {
        ...base,
        protection: protection(),
        fetch: (_url, received) => {
          init = received;
          return Promise.resolve(response(200));
        },
      },
      { method: 'POST', path: '/v1/prices/history', body: '{"range":"week"}' },
    );
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json' });
  });

  it('treats a response that does not verify as unavailable, never as data', async () => {
    const result = await signedRequest(
      {
        ...base,
        protection: protection({
          verify: () => {
            throw new Error('bad signature');
          },
        }),
        fetch: () => Promise.resolve(response(200)),
      },
      { method: 'GET', path: '/v1/prices' },
    );
    expect(result).toEqual({ ok: false, reason: 'unverified' });
  });

  it('retries once at the announced difficulty after pow_insufficient', async () => {
    const difficulties: number[] = [];
    let attempt = 0;
    const result = await signedRequest(
      {
        ...base,
        protection: protection({
          solvePow: (_hash, difficulty) => {
            difficulties.push(difficulty);
            return bytes(0, 0, 0, 0, 0, 0, 0, 1);
          },
        }),
        fetch: () => {
          attempt += 1;
          return Promise.resolve(
            attempt === 1 ? response(401, { 'vigil-pow-difficulty': '22' }) : response(200),
          );
        },
      },
      { method: 'GET', path: '/v1/prices' },
    );
    expect(result.ok).toBe(true);
    expect(difficulties).toEqual([20, 22]);
  });

  it('never solves above the contract maximum of 24', async () => {
    const difficulties: number[] = [];
    await signedRequest(
      {
        ...base,
        protection: protection({
          solvePow: (_hash, difficulty) => {
            difficulties.push(difficulty);
            return bytes(0, 0, 0, 0, 0, 0, 0, 1);
          },
        }),
        fetch: () => Promise.resolve(response(401, { 'vigil-pow-difficulty': '40' })),
      },
      { method: 'GET', path: '/v1/prices' },
    );
    expect(Math.max(...difficulties)).toBeLessThanOrEqual(24);
  });

  it.each([
    [429, 'rate-limited'],
    [503, 'unavailable'],
    [500, 'unavailable'],
    [400, 'rejected'],
  ] as const)('maps status %s to %s', async (status, reason) => {
    const result = await signedRequest(
      { ...base, protection: protection(), fetch: () => Promise.resolve(response(status)) },
      { method: 'GET', path: '/v1/prices' },
    );
    expect(result).toEqual({ ok: false, reason });
  });

  it('reports offline when the network call throws', async () => {
    const result = await signedRequest(
      {
        ...base,
        protection: protection(),
        fetch: () => Promise.reject(new Error('Network request failed')),
      },
      { method: 'GET', path: '/v1/prices' },
    );
    expect(result).toEqual({ ok: false, reason: 'offline' });
  });
});
