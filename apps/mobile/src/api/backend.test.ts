import { PhishingList } from '../walletconnect/phishing';
import { createBackend, type BackendDeps } from './backend';
import type { FetchResponse, Protection } from './signedRequest';

const buffer = (...values: number[]) => new Uint8Array(values).buffer;

const protection: Protection = {
  canonicalRequest: () => ({ requestHash: buffer(1), nonce: 'n'.repeat(22) }),
  solvePow: () => Promise.resolve(buffer(0, 0, 0, 0, 0, 0, 0, 1)),
  verify: (envelope) => envelope,
};

function reply(status: number, body: string): FetchResponse {
  return {
    status,
    headers: { get: () => null },
    arrayBuffer: () => Promise.resolve(new TextEncoder().encode(body).buffer),
  };
}

function setup(respond: (url: string) => FetchResponse | Promise<FetchResponse>) {
  const urls: string[] = [];
  const deps: BackendDeps = {
    config: { origin: 'https://api.example', walletConnectMetadataUrl: null },
    protection,
    fetch: (url) => {
      urls.push(url);
      return Promise.resolve(respond(url));
    },
    nowSeconds: () => 1_765_188_000,
    nowMs: () => 1_765_188_000_000,
    bundledPhishing: PhishingList.empty(),
  };
  return { backend: createBackend(deps), urls };
}

const pricesBody = JSON.stringify({
  prices: [
    { chain_id: '1', token: null, usd_e18: '3686100000000000000000', usd_24h_ago_e18: null },
  ],
  as_of: '2026-12-08T10:00:00Z',
});

describe('createBackend', () => {
  it('fetches prices through the signed sender', async () => {
    const { backend, urls } = setup(() => reply(200, pricesBody));
    const result = await backend.priceClient.list();
    expect(urls).toEqual(['https://api.example/v1/prices']);
    expect(result.ok && result.snapshot.entries).toHaveLength(1);
  });

  it('never asks for the price history of a testnet token', async () => {
    const { backend, urls } = setup(() => reply(200, '{}'));
    const result = await backend.priceClient.history({
      chainId: 11155111,
      token: null,
      range: 'week',
    });
    expect(result).toEqual({ ok: false, reason: 'rejected' });
    expect(urls).toEqual([]);
  });

  it('asks for the history of a mainnet token with the token in the body', async () => {
    const { backend, urls } = setup(() =>
      reply(200, JSON.stringify({ points: [], as_of: '2026-12-08T10:00:00Z' })),
    );
    const result = await backend.priceClient.history({ chainId: 1, token: null, range: 'week' });
    expect(urls).toEqual(['https://api.example/v1/prices/history']);
    expect(result.ok).toBe(true);
  });

  it('marks the backend unavailable after a response that fails to verify', async () => {
    const { backend } = setup(() => reply(200, pricesBody));
    const unverifying: Protection = {
      ...protection,
      verify: () => {
        throw new Error('bad');
      },
    };
    const broken = createBackend({
      config: { origin: 'https://api.example', walletConnectMetadataUrl: null },
      protection: unverifying,
      fetch: () => Promise.resolve(reply(200, pricesBody)),
      nowSeconds: () => 1,
      nowMs: () => 1,
      bundledPhishing: PhishingList.empty(),
    });
    expect(backend.status.get().available).toBe(true);
    expect(await broken.priceClient.list()).toEqual({ ok: false, reason: 'unverified' });
    expect(broken.status.get().available).toBe(false);
  });

  it('reads as unavailable, without any network call, when the build has no backend', async () => {
    const fetch = jest.fn(() => Promise.resolve(reply(200, '')));
    const backend = createBackend({
      config: null,
      protection,
      fetch,
      nowSeconds: () => 1,
      nowMs: () => 1,
      bundledPhishing: PhishingList.empty(),
    });
    expect(await backend.priceClient.list()).toEqual({ ok: false, reason: 'unavailable' });
    expect(
      await backend.verdict({
        chainId: 1,
        from: '0x52908400098527886E0F7030069857D2E4169EE7',
        unsignedTransaction: '0x02',
        headBlock: null,
      }),
    ).toEqual({ ok: false, reason: 'unavailable' });
    expect(
      await backend.approvals({
        chainId: 1,
        owner: '0x52908400098527886E0F7030069857D2E4169EE7',
        fromBlock: 0n,
        headBlock: 100n,
      }),
    ).toEqual({ ok: false, reason: 'unavailable' });
    expect(await backend.flags(undefined)).toEqual({ ok: false, reason: 'unavailable' });
    expect(await backend.health()).toEqual({ kind: 'error' });
    expect(fetch).not.toHaveBeenCalled();
    expect(backend.host).toBeNull();
  });

  it('exposes the host for the settings row', () => {
    expect(setup(() => reply(200, '')).backend.host).toBe('api.example');
  });

  it('tests the connection against /health', async () => {
    const { backend, urls } = setup(() => reply(200, '{"status":"ok"}'));
    expect(await backend.health()).toMatchObject({ kind: 'ok' });
    expect(urls).toEqual(['https://api.example/health']);
  });

  it('syncs the phishing lists from the backend', async () => {
    const page = JSON.stringify({
      block_add: ['bad.example'],
      block_remove: [],
      allow_add: [],
      allow_remove: [],
      next: '1',
      has_more: false,
      source_updated_at: '2026-12-08T09:40:00Z',
    });
    const { backend, urls } = setup(() => reply(200, page));
    await backend.phishing.refresh();
    expect(urls).toEqual(['https://api.example/v1/phishing-domains']);
    expect(backend.phishing.store.get().check('bad.example')).toBe('blocked');
  });

  it('probes with a signed request only while unavailable and the health check passes', async () => {
    const calls: string[] = [];
    const { backend } = setup((url) => {
      calls.push(url);
      if (url.endsWith('/health')) return reply(200, '{"status":"ok"}');
      return reply(
        200,
        JSON.stringify({ flags: [], next: '0', has_more: false, watcher_head: [] }),
      );
    });
    await backend.probe();
    expect(calls).toEqual(['https://api.example/health']);
    backend.status.set({ available: false });
    await backend.probe();
    expect(calls).toEqual([
      'https://api.example/health',
      'https://api.example/health',
      'https://api.example/v1/flags',
    ]);
    expect(backend.status.get().available).toBe(true);
  });

  it('sends one queue request per vault while a slow server has not answered', async () => {
    let release: (response: FetchResponse) => void = () => undefined;
    const { backend, urls } = setup(
      () =>
        new Promise<FetchResponse>((resolve) => {
          release = resolve;
        }),
    );
    const query = {
      chainId: 84532,
      safe: '0x00000000000000000000000000000000000000a1',
      delay: '0x00000000000000000000000000000000000000d1',
      fromNonce: 0n,
      headBlock: 100n,
    } as const;
    const first = backend.vaultQueue(query);
    const second = backend.vaultQueue({ ...query, headBlock: 101n });
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(urls.filter((url) => url.endsWith('/v1/vaults/queue'))).toHaveLength(1);
    release(reply(500, '{}'));
    await Promise.all([first, second]);
    void backend.vaultQueue(query);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(urls.filter((url) => url.endsWith('/v1/vaults/queue'))).toHaveLength(2);
  });
});
