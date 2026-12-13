import type { Send, SignedRequest, SignedResult } from '../api/signedRequest';
import { registerPushToken, watchVault } from './registration';

const done: SignedResult = {
  ok: true,
  body: new Uint8Array(),
  envelope: new Uint8Array(),
  requestHash: new Uint8Array(),
};

function recorder(result: SignedResult = done) {
  const requests: SignedRequest[] = [];
  const send: Send = (request) => {
    requests.push(request);
    return Promise.resolve(result);
  };
  return { send, requests };
}

const safe = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' as const;
const delay = '0x1111111111111111111111111111111111111111' as const;

describe('registerPushToken', () => {
  it('sends the provider, token and platform and nothing that identifies a persona', async () => {
    const { send, requests } = recorder();
    const result = await registerPushToken(send, {
      token: 'ExponentPushToken[abcdefghijklmnopqrstuv]',
      platform: 'android',
    });
    expect(result).toEqual({ ok: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/v1/push-tokens', unsigned: true });
    expect(JSON.parse(requests[0]?.body ?? '')).toEqual({
      provider: 'expo',
      token: 'ExponentPushToken[abcdefghijklmnopqrstuv]',
      platform: 'android',
    });
  });

  it.each([[''], ['a'.repeat(513)], ['tab\there'], ['naïve']])(
    'refuses the token %p before it reaches the network',
    async (token) => {
      const { send, requests } = recorder();
      expect(await registerPushToken(send, { token, platform: 'ios' })).toEqual({
        ok: false,
        reason: 'rejected',
      });
      expect(requests).toEqual([]);
    },
  );

  it('reports the reason a write failed', async () => {
    const { send } = recorder({ ok: false, reason: 'rate-limited' });
    expect(await registerPushToken(send, { token: 'abc', platform: 'ios' })).toEqual({
      ok: false,
      reason: 'rate-limited',
    });
  });
});

describe('watchVault', () => {
  it('sends only the public vault facts', async () => {
    const { send, requests } = recorder();
    await watchVault(send, { chainId: 84532, safe, delay });
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/v1/vaults/watch', unsigned: true });
    expect(JSON.parse(requests[0]?.body ?? '')).toEqual({
      chain_id: '84532',
      safe,
      delay_module: delay,
    });
  });

  it('refuses an address that is not one', async () => {
    const { send, requests } = recorder();
    const bad = await watchVault(send, { chainId: 1, safe: '0x12', delay });
    expect(bad).toEqual({ ok: false, reason: 'rejected' });
    expect(requests).toEqual([]);
  });
});
