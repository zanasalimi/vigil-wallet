import { verifiedBody } from '../../test/fakes/signed';
import type { Send, SignedRequest } from '../api/signedRequest';
import { requestApprovals } from './request';

const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const page = JSON.stringify({
  approvals: [],
  risk: [],
  to_block: '90',
  head_block: '100',
  has_more: false,
});

function capture(reply: Awaited<ReturnType<Send>>) {
  const sent: SignedRequest[] = [];
  const send: Send = (request) => {
    sent.push(request);
    return Promise.resolve(reply);
  };
  return { send, sent };
}

describe('requestApprovals', () => {
  it('posts the owner in the body, never in the path, bound to the chain', async () => {
    const { send, sent } = capture(verifiedBody(page));
    const result = await requestApprovals(send, {
      chainId: 11155111,
      owner,
      fromBlock: 0n,
      headBlock: 1000n,
    });
    expect(result.ok).toBe(true);
    const [request] = sent;
    expect(request?.method).toBe('POST');
    expect(request?.path).toBe('/v1/approvals');
    expect(request?.query ?? '').toBe('');
    expect(JSON.parse(request?.body ?? '{}')).toEqual({
      chain_id: '11155111',
      owner,
      from_block: '0',
    });
    expect(request?.binding).toEqual({ kind: 'chain', chainId: 11155111n, minBlock: 936n });
    // Longer than the server's own page budget plus proof of work on a slow phone.
    expect(request?.timeoutMs).toBe(20_000);
  });

  it('reports a transport failure as offline, a refusal to answer as rate-limited and anything else as unavailable', async () => {
    const query = { chainId: 1, owner, fromBlock: 0n, headBlock: 1000n };
    expect(await requestApprovals(capture({ ok: false, reason: 'offline' }).send, query)).toEqual({
      ok: false,
      reason: 'offline',
    });
    expect(
      await requestApprovals(capture({ ok: false, reason: 'rate-limited' }).send, query),
    ).toEqual({
      ok: false,
      reason: 'rate-limited',
    });
    for (const reason of ['timeout', 'unavailable', 'unverified', 'rejected'] as const) {
      expect(await requestApprovals(capture({ ok: false, reason }).send, query)).toEqual({
        ok: false,
        reason: 'unavailable',
      });
    }
  });

  it('a cursor past the head is refused', async () => {
    const ahead = JSON.stringify({
      approvals: [],
      risk: [],
      to_block: '9223372036854775808',
      head_block: '9223372036854775808',
      has_more: false,
    });
    const query = { chainId: 1, owner, fromBlock: 0n, headBlock: 1000n };
    expect(await requestApprovals(capture(verifiedBody(ahead)).send, query)).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    const near = JSON.stringify({
      approvals: [],
      risk: [],
      to_block: '1064',
      head_block: '1064',
      has_more: false,
    });
    expect((await requestApprovals(capture(verifiedBody(near)).send, query)).ok).toBe(true);
    const over = near.replaceAll('1064', '1065');
    expect((await requestApprovals(capture(verifiedBody(over)).send, query)).ok).toBe(false);
  });

  it('treats a verified body of the wrong shape as unavailable', async () => {
    const { send } = capture(verifiedBody('{}'));
    expect(
      await requestApprovals(send, { chainId: 1, owner, fromBlock: 0n, headBlock: 1000n }),
    ).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('refuses an owner that is not an address without sending', async () => {
    const { send, sent } = capture(verifiedBody(page));
    const result = await requestApprovals(send, {
      chainId: 1,
      owner: 'nope',
      fromBlock: 0n,
      headBlock: 10n,
    });
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    expect(sent).toEqual([]);
  });

  it('reads a server that has dropped the cursor as unavailable', async () => {
    const { send } = capture({ ok: false, reason: 'gone' });
    expect(
      await requestApprovals(send, { chainId: 1, owner, fromBlock: 5n, headBlock: 1000n }),
    ).toEqual({ ok: false, reason: 'unavailable' });
  });
});
