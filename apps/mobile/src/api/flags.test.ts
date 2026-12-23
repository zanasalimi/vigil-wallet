import { verifiedBody } from '../../test/fakes/signed';
import { fetchFlags, parseFlags } from './flags';
import type { Send, SignedRequest, SignedResult } from './signedRequest';

const flag = {
  id: '1042',
  chain_id: '11155111',
  address: '0x52908400098527886E0F7030069857D2E4169EE7',
  kind: 'transfer_burst',
  severity: 'red',
  block_number: '7311920',
  published_at: '2026-12-08T10:00:00Z',
};

const body = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    flags: [flag],
    next: '1042',
    has_more: false,
    watcher_head: [{ chain_id: '11155111', block_number: '7311925' }],
    simulation: [{ chain_id: '11155111', ok: true }],
    ...overrides,
  });

describe('parseFlags', () => {
  it('reads a feed page as the contract defines it', () => {
    expect(parseFlags(body())).toEqual({
      flags: [
        {
          id: '1042',
          chainId: 11155111,
          address: '0x52908400098527886E0F7030069857D2E4169EE7',
          kind: 'transfer_burst',
          severity: 'red',
          blockNumber: 7311920n,
          publishedAtMs: Date.parse('2026-12-08T10:00:00Z'),
          facts: {},
        },
      ],
      next: '1042',
      hasMore: false,
      watcherHead: [{ chainId: 11155111, blockNumber: 7311925n }],
      simulation: [{ chainId: 11155111, ok: true }],
    });
  });

  it('reads the simulation liveness of every chain', () => {
    const simulation = [
      { chain_id: '1', ok: true },
      { chain_id: '8453', ok: false },
    ];
    expect(parseFlags(body({ simulation }))?.simulation).toEqual([
      { chainId: 1, ok: true },
      { chainId: 8453, ok: false },
    ]);
  });

  it.each([
    ['missing', undefined],
    ['not a list', 'yes'],
    ['an item that is not an object', [1]],
    ['a bad chain id', [{ chain_id: 'x', ok: true }]],
    ['a chain id that is a number', [{ chain_id: 1, ok: true }]],
    ['an ok that is not a boolean', [{ chain_id: '1', ok: 'true' }]],
    ['a missing ok', [{ chain_id: '1' }]],
  ])('rejects the page when simulation is %s', (_name, simulation) => {
    expect(parseFlags(body({ simulation }))).toBeNull();
  });

  it('keeps the advisory facts that are plain values and drops everything else', () => {
    const facts = { victims: 31, previous: null, reference: 'list-7', nested: { a: 1 }, many: [1] };
    expect(parseFlags(body({ flags: [{ ...flag, facts }] }))?.flags[0]?.facts).toEqual({
      victims: 31,
      previous: null,
      reference: 'list-7',
    });
  });

  it('reads a feed without watcher heads as having none', () => {
    expect(parseFlags(body({ watcher_head: undefined }))?.watcherHead).toEqual([]);
  });

  it.each([
    ['a head with a bad chain', { chain_id: 'x', block_number: '1' }],
    ['a head with a bad block', { chain_id: '1', block_number: '-1' }],
  ])('rejects the page for %s', (_name, head) => {
    expect(parseFlags(body({ watcher_head: [head] }))).toBeNull();
  });

  it('knows the vault kinds', () => {
    const kinds = ['vault_tx_queued', 'vault_config_change', 'vault_no_expiry'];
    const parsed = parseFlags(body({ flags: kinds.map((kind) => ({ ...flag, kind })) }));
    expect(parsed?.flags.map((item) => item.kind)).toEqual(kinds);
  });

  it('reads an unknown severity as red and an unknown kind as unknown', () => {
    const parsed = parseFlags(body({ flags: [{ ...flag, severity: 'purple', kind: 'new_kind' }] }));
    expect(parsed?.flags[0]).toMatchObject({ severity: 'red', kind: 'unknown' });
  });

  it('keeps the caution severity', () => {
    expect(
      parseFlags(body({ flags: [{ ...flag, severity: 'caution' }] }))?.flags[0]?.severity,
    ).toBe('caution');
  });

  it.each([
    ['not json', 'x'],
    ['no flags list', body({ flags: undefined })],
    ['a flag with a bad address', body({ flags: [{ ...flag, address: '0x12' }] })],
    ['a flag with a signed id', body({ flags: [{ ...flag, id: '-1' }] })],
    ['a flag with a leading zero block', body({ flags: [{ ...flag, block_number: '07' }] })],
    ['a flag with a bad time', body({ flags: [{ ...flag, published_at: 'soon' }] })],
    ['a flag that is not an object', body({ flags: [5] })],
    ['a cursor that is not a string', body({ next: 1 })],
    ['has_more that is not a boolean', body({ has_more: 1 })],
    ['more than 500 flags', body({ flags: Array.from({ length: 501 }, () => flag) })],
  ])('rejects %s', (_name, text) => {
    expect(parseFlags(text)).toBeNull();
  });
});

function sender(results: SignedResult[]) {
  const requests: SignedRequest[] = [];
  const queue = [...results];
  const send: Send = (request) => {
    requests.push(request);
    return Promise.resolve(queue.shift() ?? { ok: false, reason: 'unavailable' });
  };
  return { send, requests };
}

describe('fetchFlags', () => {
  it('follows has_more until the feed is complete', async () => {
    const { send, requests } = sender([
      verifiedBody(body({ has_more: true, next: '5' })),
      verifiedBody(body({ flags: [{ ...flag, id: '6' }], next: '6' })),
    ]);
    const result = await fetchFlags(send, undefined);
    expect(requests.map((request) => request.query)).toEqual([undefined, 'since=5']);
    expect(result).toMatchObject({ ok: true, next: '6' });
    expect(result.ok && result.flags.map((item) => item.id)).toEqual(['1042', '6']);
  });

  it('keeps every page exactly as the core verified it, for the native wake check', async () => {
    const first = verifiedBody(body({ has_more: true, next: '5' }));
    const second = verifiedBody(body({ flags: [{ ...flag, id: '6' }], next: '6' }));
    const result = await fetchFlags(sender([first, second]).send, undefined);
    expect(result.ok && result.pages).toEqual(
      [first, second].map((reply) =>
        reply.ok ? { envelope: reply.envelope, requestHash: reply.requestHash } : null,
      ),
    );
  });

  it('keeps only the pages of the restarted feed when the cursor was too old', async () => {
    const fresh = verifiedBody(body());
    const result = await fetchFlags(sender([{ ok: false, reason: 'gone' }, fresh]).send, '1');
    expect(result.ok && result.pages).toHaveLength(1);
  });

  it('starts from the given cursor', async () => {
    const { send, requests } = sender([verifiedBody(body())]);
    await fetchFlags(send, '900');
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/v1/flags', query: 'since=900' });
    expect(await fetchFlags(sender([verifiedBody(body())]).send, '900')).toMatchObject({
      restarted: false,
    });
  });

  it('starts again without a cursor when it is past the retention', async () => {
    const { send, requests } = sender([{ ok: false, reason: 'gone' }, verifiedBody(body())]);
    const result = await fetchFlags(send, '1');
    expect(result).toMatchObject({ ok: true, restarted: true });
    expect(requests.map((request) => request.query)).toEqual(['since=1', undefined]);
  });

  it('stops after a bounded number of pages and keeps them, so the next fetch goes on from there', async () => {
    const endless = Array.from({ length: 30 }, (_, index) =>
      verifiedBody(body({ has_more: true, next: String(index + 1) })),
    );
    const { send, requests } = sender(endless);
    const result = await fetchFlags(send, undefined);
    expect(requests).toHaveLength(20);
    expect(result).toMatchObject({ ok: true, next: '20', restarted: false, complete: false });
    expect(result.ok && result.pages).toHaveLength(20);
  });

  it('fails as a whole when any page fails, so no partial feed is returned', async () => {
    const { send } = sender([
      verifiedBody(body({ has_more: true })),
      { ok: false, reason: 'unverified' },
    ]);
    expect(await fetchFlags(send, undefined)).toEqual({ ok: false, reason: 'unverified' });
  });

  it('reports a verified body that does not parse as unverified', async () => {
    const { send } = sender([verifiedBody('{}')]);
    expect(await fetchFlags(send, undefined)).toEqual({ ok: false, reason: 'unverified' });
  });
});
