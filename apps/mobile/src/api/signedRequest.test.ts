import { backgroundSlots, createSender, type Protection, type SenderDeps } from './signedRequest';

const bytes = (...values: number[]) => new Uint8Array(values).buffer;
const requestHash = bytes(1, 2, 3);

function protection(overrides: Partial<Protection> = {}): Protection {
  return {
    canonicalRequest: () => ({ requestHash, nonce: 'n'.repeat(22) }),
    solvePow: () => Promise.resolve(bytes(0, 0, 0, 0, 0, 0, 0, 255)),
    verify: () => bytes(123),
    ...overrides,
  };
}

function response(
  status: number,
  headers: Record<string, string> = {},
  body: ArrayBuffer | string = bytes(9),
) {
  const buffer = typeof body === 'string' ? new TextEncoder().encode(body).buffer : body;
  return {
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    arrayBuffer: () => Promise.resolve(buffer),
  };
}

const errorBody = (code: string) => JSON.stringify({ error: { code } });

function deps(overrides: Partial<SenderDeps> = {}): SenderDeps {
  return {
    origin: 'https://api.example',
    protection: protection(),
    fetch: () => Promise.resolve(response(200)),
    nowSeconds: () => 1_765_188_000,
    ...overrides,
  };
}

const get = { method: 'GET', path: '/v1/prices' } as const;

describe('createSender', () => {
  it('keeps room for the checks before signing while background reads are slow', async () => {
    const started: string[] = [];
    const send = createSender(
      deps({
        fetch: (url) => {
          started.push(url);
          // Background reads hang; the signing checks answer.
          return url.includes('/v1/simulate') || url.includes('/v1/risk/')
            ? Promise.resolve(response(200))
            : new Promise(() => undefined);
        },
      }),
    );
    for (let i = 0; i < 8; i += 1) void send({ method: 'POST', path: '/v1/approvals', body: '{}' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started).toHaveLength(backgroundSlots);
    await expect(send({ method: 'POST', path: '/v1/simulate', body: '{}' })).resolves.toMatchObject(
      {
        ok: true,
      },
    );
    await expect(send({ method: 'GET', path: '/v1/risk/1/0xabc' })).resolves.toMatchObject({
      ok: true,
    });
  });

  it('stamps a queued background request when it leaves the queue, not when it joined', async () => {
    let now = 1_765_188_000;
    const stamps: string[] = [];
    const release: (() => void)[] = [];
    const send = createSender(
      deps({
        nowSeconds: () => now,
        fetch: (_url, init) => {
          stamps.push((init.headers as Record<string, string>)['Vigil-Timestamp'] ?? '');
          return new Promise((resolve) => {
            release.push(() => {
              resolve(response(200));
            });
          });
        },
      }),
    );
    const sends = Array.from({ length: backgroundSlots + 1 }, () =>
      send({ method: 'POST', path: '/v1/approvals', body: '{}' }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    now += 30;
    release[0]?.();
    await sends[0];
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(stamps.at(-1)).toBe(String(now));
    release.forEach((done) => {
      done();
    });
    await Promise.all(sends);
  });

  it('sends the protection headers and returns the verified body with its envelope', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const send = createSender(
      deps({
        fetch: (url, init) => {
          calls.push({ url, init });
          return Promise.resolve(response(200));
        },
      }),
    );
    const result = await send(get);
    expect(result).toEqual({
      ok: true,
      body: new Uint8Array([123]),
      envelope: new Uint8Array([9]),
      requestHash: new Uint8Array([1, 2, 3]),
    });
    expect(calls[0]?.url).toBe('https://api.example/v1/prices');
    expect(calls[0]?.init.headers).toEqual({
      'Vigil-Timestamp': '1765188000',
      'Vigil-Nonce': 'n'.repeat(22),
      'Vigil-Pow': 'AAAAAAAAAP8',
    });
    expect(calls[0]?.init.redirect).toBe('error');
  });

  it('accepts a 204 as success for a write that has no signed answer, and verifies nothing', async () => {
    const verify = jest.fn(() => bytes(1));
    const send = createSender(
      deps({
        protection: protection({ verify }),
        fetch: () => Promise.resolve(response(204, {}, bytes())),
      }),
    );
    const result = await send({
      method: 'POST',
      path: '/v1/push-tokens',
      body: '{}',
      unsigned: true,
    });
    expect(result).toMatchObject({ ok: true, body: new Uint8Array() });
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not accept a 204 for a request that expects a signed answer', async () => {
    const send = createSender(deps({ fetch: () => Promise.resolve(response(204, {}, bytes())) }));
    expect(await send(get)).toEqual({ ok: false, reason: 'rejected' });
  });

  it('puts the query in the URL and in the canonical request, without the question mark', async () => {
    const urls: string[] = [];
    let canonicalQuery: string | undefined;
    const send = createSender(
      deps({
        protection: protection({
          canonicalRequest: (parts) => {
            canonicalQuery = parts.query;
            return { requestHash, nonce: 'n'.repeat(22) };
          },
        }),
        fetch: (url) => {
          urls.push(url);
          return Promise.resolve(response(200));
        },
      }),
    );
    await send({ method: 'GET', path: '/v1/flags', query: 'since=1042' });
    expect(urls[0]).toBe('https://api.example/v1/flags?since=1042');
    expect(canonicalQuery).toBe('since=1042');
  });

  it('posts a JSON body with the content type and hashes the exact bytes', async () => {
    let init: RequestInit | undefined;
    let hashed: ArrayBuffer | undefined;
    const send = createSender(
      deps({
        protection: protection({
          canonicalRequest: (parts) => {
            hashed = parts.body;
            return { requestHash, nonce: 'n'.repeat(22) };
          },
        }),
        fetch: (_url, received) => {
          init = received;
          return Promise.resolve(response(200));
        },
      }),
    );
    await send({ method: 'POST', path: '/v1/prices/history', body: '{"range":"week"}' });
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('{"range":"week"}');
    expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(new TextDecoder().decode(hashed)).toBe('{"range":"week"}');
  });

  it('passes the requested binding to verification', async () => {
    const seen: unknown[] = [];
    const send = createSender(
      deps({
        protection: protection({
          verify: (_envelope, _hash, binding) => {
            seen.push(binding);
            return bytes(1);
          },
        }),
      }),
    );
    await send(get);
    await send({
      ...get,
      binding: { kind: 'chain', chainId: 11155111n, minBlock: 5n },
    });
    expect(seen).toEqual([
      { kind: 'chain-independent' },
      { kind: 'chain', chainId: 11155111n, minBlock: 5n },
    ]);
  });

  it('treats a response that does not verify as unverified, never as data', async () => {
    const send = createSender(
      deps({
        protection: protection({
          verify: () => {
            throw new Error('bad signature');
          },
        }),
      }),
    );
    expect(await send(get)).toEqual({ ok: false, reason: 'unverified' });
  });

  it('refuses a declared length over 1 MiB before reading the body', async () => {
    const arrayBuffer = jest.fn(() => Promise.resolve(bytes(9)));
    const verify = jest.fn(() => bytes(1));
    const send = createSender(
      deps({
        protection: protection({ verify }),
        fetch: () =>
          Promise.resolve({
            ...response(200, { 'content-length': '1048577' }),
            arrayBuffer,
          }),
      }),
    );
    expect(await send(get)).toEqual({ ok: false, reason: 'unverified' });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
  });

  it('stops reading a streamed body at 1 MiB', async () => {
    const cancel = jest.fn(() => Promise.resolve());
    let reads = 0;
    const body = {
      getReader: () => ({
        read: () => {
          reads += 1;
          return Promise.resolve({ done: false, value: new Uint8Array(600_000) });
        },
        cancel,
      }),
    };
    const send = createSender(
      deps({
        fetch: () =>
          Promise.resolve({
            ...response(200),
            body: body as unknown as ReadableStream<Uint8Array>,
          }),
      }),
    );
    expect(await send(get)).toEqual({ ok: false, reason: 'unverified' });
    expect(reads).toBe(2);
    expect(cancel).toHaveBeenCalled();
  });

  it('reads a streamed body that fits and verifies it', async () => {
    const body = {
      getReader: () => {
        const parts = [new Uint8Array([1, 2]), new Uint8Array([3])];
        return {
          read: () => {
            const value = parts.shift();
            return Promise.resolve(value === undefined ? { done: true } : { done: false, value });
          },
          cancel: () => Promise.resolve(),
        };
      },
    };
    const verify = jest.fn(() => bytes(1));
    const send = createSender(
      deps({
        protection: protection({ verify }),
        fetch: () =>
          Promise.resolve({
            ...response(200),
            body: body as unknown as ReadableStream<Uint8Array>,
          }),
      }),
    );
    expect((await send(get)).ok).toBe(true);
    expect(new Uint8Array((verify.mock.calls as unknown[][])[0]?.[0] as ArrayBuffer)).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it('rejects a body over 1 MiB without handing it to the verifier', async () => {
    const verify = jest.fn(() => bytes(1));
    const send = createSender(
      deps({
        protection: protection({ verify }),
        fetch: () => Promise.resolve(response(200, {}, new ArrayBuffer(1_048_577))),
      }),
    );
    expect(await send(get)).toEqual({ ok: false, reason: 'unverified' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not touch the network when the request cannot be protected', async () => {
    const fetch = jest.fn(() => Promise.resolve(response(200)));
    const send = createSender(
      deps({
        fetch,
        protection: protection({
          canonicalRequest: () => {
            throw new Error('core missing');
          },
        }),
      }),
    );
    expect(await send(get)).toEqual({ ok: false, reason: 'unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('retries once at the announced difficulty after pow_insufficient', async () => {
    const difficulties: number[] = [];
    let attempt = 0;
    const send = createSender(
      deps({
        protection: protection({
          solvePow: (_hash, difficulty) => {
            difficulties.push(difficulty);
            return Promise.resolve(bytes(0, 0, 0, 0, 0, 0, 0, 1));
          },
        }),
        fetch: () => {
          attempt += 1;
          return Promise.resolve(
            attempt === 1
              ? response(401, { 'vigil-pow-difficulty': '22' }, errorBody('pow_insufficient'))
              : response(200),
          );
        },
      }),
    );
    expect((await send(get)).ok).toBe(true);
    expect(difficulties).toEqual([20, 22]);
  });

  it('never solves above the contract maximum of 24', async () => {
    const difficulties: number[] = [];
    const send = createSender(
      deps({
        protection: protection({
          solvePow: (_hash, difficulty) => {
            difficulties.push(difficulty);
            return Promise.resolve(bytes(0, 0, 0, 0, 0, 0, 0, 1));
          },
        }),
        fetch: () =>
          Promise.resolve(
            response(401, { 'vigil-pow-difficulty': '40' }, errorBody('pow_insufficient')),
          ),
      }),
    );
    await send(get);
    expect(Math.max(...difficulties)).toBeLessThanOrEqual(24);
  });

  it('retries once with the server clock after clock_skew and remembers the offset', async () => {
    const stamps: bigint[] = [];
    let attempt = 0;
    const send = createSender(
      deps({
        protection: protection({
          canonicalRequest: (parts) => {
            stamps.push(parts.timestamp);
            return { requestHash, nonce: 'n'.repeat(22) };
          },
        }),
        fetch: () => {
          attempt += 1;
          return Promise.resolve(
            attempt === 1
              ? response(
                  401,
                  { date: new Date((1_765_188_000 + 600) * 1000).toUTCString() },
                  errorBody('clock_skew'),
                )
              : response(200),
          );
        },
      }),
    );
    expect((await send(get)).ok).toBe(true);
    expect(stamps).toEqual([1_765_188_000n, 1_765_188_600n]);
    await send(get);
    expect(stamps[2]).toBe(1_765_188_600n);
  });

  it('gives up after a second clock_skew', async () => {
    const fetch = jest.fn(() =>
      Promise.resolve(
        response(401, { date: new Date(1_765_188_600_000).toUTCString() }, errorBody('clock_skew')),
      ),
    );
    const result = await createSender(deps({ fetch }))(get);
    expect(result).toEqual({ ok: false, reason: 'rejected' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [429, 'rate_limited', 'rate-limited'],
    [503, 'unavailable', 'unavailable'],
    [500, 'internal', 'unavailable'],
    [410, 'gone', 'gone'],
    [400, 'bad_request', 'rejected'],
    [422, 'validation_failed', 'rejected'],
    [401, 'request_invalid', 'rejected'],
  ] as const)('maps status %s to %s', async (status, code, reason) => {
    const send = createSender(
      deps({ fetch: () => Promise.resolve(response(status, {}, errorBody(code))) }),
    );
    expect(await send(get)).toEqual({ ok: false, reason });
  });

  it('accepts the empty 204 of an unsigned route without asking the verifier', async () => {
    let verified = false;
    const send = createSender(
      deps({
        protection: protection({
          verify: () => {
            verified = true;
            return bytes(1);
          },
        }),
        fetch: () => Promise.resolve(response(204, {}, bytes())),
      }),
    );
    const result = await send({
      method: 'POST',
      path: '/v1/vaults/watch',
      body: '{}',
      unsigned: true,
    });
    expect(result).toMatchObject({ ok: true, body: new Uint8Array() });
    expect(verified).toBe(false);
  });

  it('does not take a 204 for an answer on a route that must be signed', async () => {
    const send = createSender(deps({ fetch: () => Promise.resolve(response(204, {}, bytes())) }));
    expect(await send(get)).toEqual({ ok: false, reason: 'rejected' });
  });

  it('never verifies or returns the body of a non-200 response', async () => {
    const verify = jest.fn(() => bytes(1));
    const send = createSender(
      deps({ protection: protection({ verify }), fetch: () => Promise.resolve(response(204)) }),
    );
    expect(await send(get)).toEqual({ ok: false, reason: 'rejected' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('reports offline when the network call throws', async () => {
    const send = createSender(
      deps({ fetch: () => Promise.reject(new Error('Network request failed')) }),
    );
    expect(await send(get)).toEqual({ ok: false, reason: 'offline' });
  });

  describe('timeout', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    const hanging: SenderDeps['fetch'] = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });

    it('aborts a hanging request after the timeout', async () => {
      const send = createSender(deps({ fetch: hanging }));
      const pending = send({ ...get, timeoutMs: 6000 });
      await jest.advanceTimersByTimeAsync(5999);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await jest.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({ ok: false, reason: 'timeout' });
    });

    it('uses a default timeout when none is given', async () => {
      const send = createSender(deps({ fetch: hanging }));
      const pending = send(get);
      await jest.advanceTimersByTimeAsync(10_000);
      expect(await pending).toEqual({ ok: false, reason: 'timeout' });
    });
  });
});
