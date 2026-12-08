import { checkHealth, probeBackend } from './health';

function reply(status: number, body: string) {
  return {
    status,
    headers: { get: () => null },
    arrayBuffer: () => Promise.resolve(new TextEncoder().encode(body).buffer),
  };
}

describe('checkHealth', () => {
  it('reports ok with the latency on a 200', async () => {
    let now = 1000;
    const result = await checkHealth({
      origin: 'https://api.example',
      fetch: () => {
        now += 42;
        return Promise.resolve(reply(200, '{"status":"ok","checks":{"postgres":"ok"}}'));
      },
      nowMs: () => now,
    });
    expect(result).toEqual({ kind: 'ok', latencyMs: 42 });
  });

  it('calls the unversioned route with no protection headers and no redirects', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    await checkHealth({
      origin: 'https://api.example',
      fetch: (url, init) => {
        calls.push({ url, init });
        return Promise.resolve(reply(200, '{"status":"ok"}'));
      },
      nowMs: () => 0,
    });
    expect(calls[0]?.url).toBe('https://api.example/health');
    expect(calls[0]?.init.headers).toBeUndefined();
    expect(calls[0]?.init.redirect).toBe('error');
  });

  it('reports fail on a 503', async () => {
    const result = await checkHealth({
      origin: 'https://api.example',
      fetch: () => Promise.resolve(reply(503, '{"status":"fail"}')),
      nowMs: () => 0,
    });
    expect(result).toEqual({ kind: 'fail' });
  });

  it.each([
    ['200 with another body', reply(200, '<html>')],
    ['a 500', reply(500, '')],
    ['a 200 that says fail', reply(200, '{"status":"fail"}')],
  ])('reports an error for %s', async (_name, response) => {
    const result = await checkHealth({
      origin: 'https://api.example',
      fetch: () => Promise.resolve(response),
      nowMs: () => 0,
    });
    expect(result).toEqual({ kind: 'error' });
  });

  it('reports an error when the network call throws', async () => {
    const result = await checkHealth({
      origin: 'https://api.example',
      fetch: () => Promise.reject(new Error('Network request failed')),
      nowMs: () => 0,
    });
    expect(result).toEqual({ kind: 'error' });
  });

  describe('timeout', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('gives up after 3 seconds', async () => {
      const pending = checkHealth({
        origin: 'https://api.example',
        fetch: (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              reject(new Error('aborted'));
            });
          }),
        nowMs: () => 0,
      });
      await jest.advanceTimersByTimeAsync(3000);
      expect(await pending).toEqual({ kind: 'error' });
    });
  });
});

describe('probeBackend', () => {
  const ok = { kind: 'ok', latencyMs: 5 } as const;

  it('confirms a healthy backend with a signed request so trust can return', async () => {
    const send = jest.fn(() => Promise.resolve({ ok: true as const }));
    const report = jest.fn();
    await probeBackend({
      health: () => Promise.resolve(ok),
      confirm: send,
      report,
      unavailable: true,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('ok');
  });

  it('skips the signed request while the backend is already trusted', async () => {
    const send = jest.fn(() => Promise.resolve({ ok: true as const }));
    await probeBackend({
      health: () => Promise.resolve(ok),
      confirm: send,
      report: jest.fn(),
      unavailable: false,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('reports a failed or unreachable health check', async () => {
    const report = jest.fn();
    const confirm = jest.fn(() => Promise.resolve({ ok: true as const }));
    await probeBackend({
      health: () => Promise.resolve({ kind: 'fail' }),
      confirm,
      report,
      unavailable: false,
    });
    await probeBackend({
      health: () => Promise.resolve({ kind: 'error' }),
      confirm,
      report,
      unavailable: false,
    });
    expect(report).toHaveBeenNthCalledWith(1, 'fail');
    expect(report).toHaveBeenNthCalledWith(2, 'fail');
    expect(confirm).not.toHaveBeenCalled();
  });
});
