import { verifiedBody } from '../../test/fakes/signed';
import { fromHex, toHex } from './encoding';
import { requestVerdict, verdictMinBlockMargin } from './simulate';
import type { Send, SignedRequest, SignedResult } from './signedRequest';

const from = '0x52908400098527886E0F7030069857D2E4169EE7';

function recorder(result: SignedResult) {
  const requests: SignedRequest[] = [];
  const send: Send = (request) => {
    requests.push(request);
    return Promise.resolve(result);
  };
  return { send, requests };
}

const input = {
  chainId: 11155111,
  from,
  unsignedTransaction: '0x02f8' as const,
  headBlock: 7_311_925n,
};

describe('requestVerdict', () => {
  it('posts the chain, sender and transaction as the contract names them', async () => {
    const { send, requests } = recorder(verifiedBody('{}'));
    await requestVerdict(send, input);
    const request = requests[0];
    expect(request).toMatchObject({ method: 'POST', path: '/v1/simulate', timeoutMs: 6000 });
    expect(JSON.parse(request?.body ?? '')).toEqual({
      chain_id: '11155111',
      from,
      tx: 'Avg',
    });
  });

  it('binds the response to the chain and to a block no older than the head minus 64', async () => {
    const { send, requests } = recorder(verifiedBody('{}'));
    await requestVerdict(send, input);
    expect(verdictMinBlockMargin).toBe(64n);
    expect(requests[0]?.binding).toEqual({
      kind: 'chain',
      chainId: 11155111n,
      minBlock: 7_311_925n - 64n,
    });
  });

  it('uses block 0 as the floor when the head is below the margin', async () => {
    const low = recorder(verifiedBody('{}'));
    await requestVerdict(low.send, { ...input, headBlock: 10n });
    expect(low.requests[0]?.binding).toMatchObject({ minBlock: 0n });
  });

  it('asks nothing when the head is unknown, since a block-0 floor accepts any old verdict', async () => {
    const unknown = recorder(verifiedBody('{}'));
    const result = await requestVerdict(unknown.send, { ...input, headBlock: null });
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    expect(unknown.requests).toHaveLength(0);
  });

  it('hands the untouched envelope and request hash to the native verifier', async () => {
    const envelope = new TextEncoder().encode('{"v":1}');
    const { send } = recorder({
      ok: true,
      body: new Uint8Array([1]),
      envelope,
      requestHash: new Uint8Array([0xab, 0xcd]),
    });
    const result = await requestVerdict(send, input);
    expect(result).toEqual({
      ok: true,
      verdict: {
        envelope: Buffer.from(envelope).toString('base64'),
        requestHash: 'abcd',
        minBlock: String(7_311_925n - 64n),
      },
      implementations: [],
    });
    expect(fromHex(toHex(envelope))).toEqual(envelope);
  });

  it.each(['timeout', 'unverified', 'unavailable', 'offline', 'rejected'] as const)(
    'returns %s as a failure with no verdict',
    async (reason) => {
      const { send } = recorder({ ok: false, reason });
      expect(await requestVerdict(send, input)).toEqual({ ok: false, reason });
    },
  );

  it('refuses a transaction over the contract limit without sending', async () => {
    const { send, requests } = recorder(verifiedBody('{}'));
    const result = await requestVerdict(send, {
      ...input,
      unsignedTransaction: `0x${'00'.repeat(131_073)}`,
    });
    expect(result).toEqual({ ok: false, reason: 'rejected' });
    expect(requests).toHaveLength(0);
  });

  it('refuses a sender that is not an address and malformed hex without sending', async () => {
    const { send, requests } = recorder(verifiedBody('{}'));
    expect(await requestVerdict(send, { ...input, from: '0x12' })).toEqual({
      ok: false,
      reason: 'rejected',
    });
    expect(await requestVerdict(send, { ...input, unsignedTransaction: '0xzz' })).toEqual({
      ok: false,
      reason: 'rejected',
    });
    expect(requests).toHaveLength(0);
  });
});
