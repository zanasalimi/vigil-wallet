import { verifiedBody } from '../../test/fakes/signed';
import type { Send, SignedRequest, SignedResult } from '../api/signedRequest';
import { parseServerQueue, requestVaultQueue, requestVaultWatch } from './serverQueue';

const safe = '0x1111111111111111111111111111111111111111';
const delay = '0x2222222222222222222222222222222222222222';
const to = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const hash = 'ab'.repeat(32);

const item = {
  nonce: '5',
  tx_hash: hash,
  to,
  value: '2000000000000000000',
  data: 'qQWcuw',
  operation: 0,
  queued_at: '2026-12-08T10:00:00Z',
  block_number: '7311920',
  tx_from: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
};
const page = {
  queue_nonce: '6',
  tx_nonce: '5',
  cooldown: '172800',
  expiration: '604800',
  items: [item],
  to_nonce: '6',
  has_more: false,
};
const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe('parseServerQueue', () => {
  it('reads the contract shape into typed values', () => {
    expect(parseServerQueue(bytesOf(page))).toEqual({
      queueNonce: 6n,
      txNonce: 5n,
      cooldown: 172_800n,
      expiration: 604_800n,
      items: [
        {
          nonce: 5n,
          txHash: `0x${hash}`,
          to,
          value: 2_000_000_000_000_000_000n,
          data: '0xa9059cbb',
          operation: 0,
          txFrom: to,
        },
      ],
      toNonce: 6n,
      hasMore: false,
    });
  });

  it('keeps an item whose data was too large as one with no data', () => {
    const parsed = parseServerQueue(
      bytesOf({ ...page, items: [{ ...item, data: null, tx_from: null }] }),
    );
    expect(parsed?.items[0]).toMatchObject({ data: null, txFrom: null });
  });

  it.each([
    ['not json', new TextEncoder().encode('nope')],
    ['a float amount', bytesOf({ ...page, items: [{ ...item, value: '1.5' }] })],
    ['an unknown operation', bytesOf({ ...page, items: [{ ...item, operation: 2 }] })],
    ['a short hash', bytesOf({ ...page, items: [{ ...item, tx_hash: 'ab' }] })],
    ['a bad address', bytesOf({ ...page, items: [{ ...item, to: 'vault.eth' }] })],
    ['a missing field', bytesOf({ ...page, cooldown: undefined })],
    ['bad base64', bytesOf({ ...page, items: [{ ...item, data: '***' }] })],
    ['more than 200 items', bytesOf({ ...page, items: Array.from({ length: 201 }, () => item) })],
  ])('refuses %s', (_name, body) => {
    expect(parseServerQueue(body)).toBeNull();
  });
});

function recorder(result: SignedResult) {
  const requests: SignedRequest[] = [];
  const send: Send = (request) => {
    requests.push(request);
    return Promise.resolve(result);
  };
  return { send, requests };
}

describe('requestVaultQueue', () => {
  const query = { chainId: 84532, safe, delay, fromNonce: 5n, headBlock: 7_311_925n } as const;

  it('puts the vault in the body and binds the answer to a block near the head', async () => {
    const { send, requests } = recorder(verifiedBody(JSON.stringify(page)));
    const result = await requestVaultQueue(send, query);
    expect(requests[0]).toMatchObject({
      method: 'POST',
      path: '/v1/vaults/queue',
      binding: { kind: 'chain', chainId: 84532n, minBlock: 7_311_925n - 64n },
    });
    expect(JSON.parse(requests[0]?.body ?? '')).toEqual({
      chain_id: '84532',
      safe,
      delay_module: delay,
      from_nonce: '5',
    });
    expect(result.ok).toBe(true);
  });

  it('treats an answer that does not parse as the server being unavailable', async () => {
    const { send } = recorder(verifiedBody('{}'));
    expect(await requestVaultQueue(send, query)).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('reports a rate limit as its own reason so callers can wait instead of failing', async () => {
    expect(
      await requestVaultQueue(recorder({ ok: false, reason: 'rate-limited' }).send, query),
    ).toEqual({ ok: false, reason: 'rate-limited' });
  });

  it('keeps offline apart from unavailable', async () => {
    expect(await requestVaultQueue(recorder({ ok: false, reason: 'offline' }).send, query)).toEqual(
      {
        ok: false,
        reason: 'offline',
      },
    );
    expect(
      await requestVaultQueue(recorder({ ok: false, reason: 'unverified' }).send, query),
    ).toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });
});

describe('requestVaultWatch', () => {
  it('registers the vault without any user data and reports whether the server took it', async () => {
    const { send, requests } = recorder({
      ok: true,
      body: new Uint8Array(),
      envelope: new Uint8Array(),
      requestHash: new Uint8Array(),
    });
    expect(await requestVaultWatch(send, { chainId: 84532, safe, delay })).toBe(true);
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/v1/vaults/watch', unsigned: true });
    expect(JSON.parse(requests[0]?.body ?? '')).toEqual({
      chain_id: '84532',
      safe,
      delay_module: delay,
    });
    expect(
      await requestVaultWatch(recorder({ ok: false, reason: 'rate-limited' }).send, {
        chainId: 1,
        safe,
        delay,
      }),
    ).toBe(false);
  });
});
