import { verifiedBody } from '../../test/fakes/signed';
import { requestRisk } from './risk';
import type { Send, SignedRequest, SignedResult } from './signedRequest';

const spender = '0x617D30A3D84ea24ff81E27B59545Ef7245dB77D7';

function recorder(result: SignedResult) {
  const requests: SignedRequest[] = [];
  const send: Send = (request) => {
    requests.push(request);
    return Promise.resolve(result);
  };
  return { send, requests };
}

const query = {
  chainId: 11155111,
  address: spender,
  role: 'spender',
  headBlock: 7_311_925n,
} as const;

describe('requestRisk', () => {
  it('asks for one address in one role, with the address in the path only', async () => {
    const { send, requests } = recorder(verifiedBody('{}'));
    await requestRisk(send, query);
    expect(requests[0]).toMatchObject({
      method: 'GET',
      path: `/v1/risk/11155111/${spender}`,
      query: 'role=spender',
    });
    expect(requests[0]?.body).toBeUndefined();
  });

  it('binds the answer to the chain and to a block within 64 of the head', async () => {
    const { send, requests } = recorder(verifiedBody('{}'));
    await requestRisk(send, query);
    expect(requests[0]?.binding).toEqual({
      kind: 'chain',
      chainId: 11155111n,
      minBlock: 7_311_925n - 64n,
    });
  });

  it('asks nothing when the head is unknown, since a block-0 floor accepts any old verdict', async () => {
    const unknown = recorder(verifiedBody('{}'));
    const result = await requestRisk(unknown.send, { ...query, headBlock: null });
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    expect(unknown.requests).toHaveLength(0);
  });

  it('hands the untouched envelope and request hash on for the core to verify again', async () => {
    const envelope = new TextEncoder().encode('{"v":1}');
    const { send } = recorder({
      ok: true,
      body: new Uint8Array([1]),
      envelope,
      requestHash: new Uint8Array([0xab, 0xcd]),
    });
    expect(await requestRisk(send, query)).toEqual({
      ok: true,
      verdict: {
        envelope: Buffer.from(envelope).toString('base64'),
        requestHash: 'abcd',
        minBlock: String(7_311_925n - 64n),
      },
    });
  });

  it('is not sent for an address that is not an address', async () => {
    const { send, requests } = recorder(verifiedBody('{}'));
    expect(await requestRisk(send, { ...query, address: '0x12' })).toEqual({
      ok: false,
      reason: 'rejected',
    });
    expect(requests).toEqual([]);
  });

  it('passes a failure on as unavailable for this decision', async () => {
    const { send } = recorder({ ok: false, reason: 'timeout' });
    expect(await requestRisk(send, query)).toEqual({ ok: false, reason: 'timeout' });
  });
});
