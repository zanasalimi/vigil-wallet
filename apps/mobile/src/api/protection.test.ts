import { protectionFrom, type CoreFunctions } from './protection';

const buffer = (...values: number[]) => new Uint8Array(values).buffer;

function core(overrides: Partial<CoreFunctions> = {}): CoreFunctions {
  return {
    canonicalRequest: () => ({ bytes: buffer(1), requestHash: buffer(2), nonce: 'n'.repeat(22) }),
    solvePow: () => buffer(3),
    verifySignedResponse: () => ({ body: buffer(4) }),
    ...overrides,
  };
}

describe('protectionFrom', () => {
  it('passes the request parts to the core as the contract names them', () => {
    const seen: unknown[] = [];
    const protection = protectionFrom(
      core({
        canonicalRequest: (parts) => {
          seen.push(parts);
          return { bytes: buffer(1), requestHash: buffer(2), nonce: 'abc' };
        },
      }),
    );
    const out = protection.canonicalRequest({
      origin: 'https://api.example',
      method: 'GET',
      path: '/v1/prices',
      query: '',
      timestamp: 5n,
      body: buffer(),
    });
    expect(seen).toEqual([
      {
        origin: 'https://api.example',
        method: 'GET',
        path: '/v1/prices',
        query: '',
        timestamp: 5n,
        body: buffer(),
      },
    ]);
    expect(out).toEqual({ requestHash: buffer(2), nonce: 'abc' });
  });

  it('resolves proof of work from a synchronous or an asynchronous core', async () => {
    const sync = protectionFrom(core({ solvePow: () => buffer(7) }));
    const later = protectionFrom(core({ solvePow: () => Promise.resolve(buffer(8)) }));
    expect(await sync.solvePow(buffer(1), 20)).toEqual(buffer(7));
    expect(await later.solvePow(buffer(1), 20)).toEqual(buffer(8));
  });

  it('refuses a difficulty above the contract maximum without calling the core', async () => {
    const solvePow = jest.fn(() => buffer(1));
    const protection = protectionFrom(core({ solvePow }));
    await expect(protection.solvePow(buffer(1), 25)).rejects.toThrow();
    expect(solvePow).not.toHaveBeenCalled();
  });

  it('returns only the verified body and lets a verification error through', () => {
    const verify = jest.fn(() => ({ body: buffer(9) }));
    const ok = protectionFrom(core({ verifySignedResponse: verify }));
    const binding = { kind: 'chain', chainId: 1n, minBlock: 2n } as const;
    expect(ok.verify(buffer(1), buffer(2), binding)).toEqual(buffer(9));
    expect(verify).toHaveBeenCalledWith(buffer(1), buffer(2), binding, undefined);

    const bad = protectionFrom(
      core({
        verifySignedResponse: () => {
          throw new Error('BadSignature');
        },
      }),
    );
    expect(() => bad.verify(buffer(1), buffer(2), { kind: 'chain-independent' })).toThrow();
  });

  it('fails closed when the core lacks the request functions', async () => {
    const protection = protectionFrom({ verifySignedResponse: () => ({ body: buffer(1) }) });
    expect(() =>
      protection.canonicalRequest({
        origin: 'https://api.example',
        method: 'GET',
        path: '/',
        query: '',
        timestamp: 1n,
        body: buffer(),
      }),
    ).toThrow();
    await expect(protection.solvePow(buffer(1), 20)).rejects.toThrow();
  });
});
