import { runChecks, type Verify } from './checks';
import type { DevFixture } from '../../modules/signer';

jest.mock('@vigil/core-ffi', () => {
  class ChainIndependent {
    readonly tag = 'ChainIndependent';
  }
  class Chain {
    readonly tag = 'Chain';
    readonly inner: unknown;
    constructor(fields: unknown) {
      this.inner = fields;
    }
  }
  return {
    ResponseBinding: { ChainIndependent, Chain },
    VerifyError: {
      instanceOf: (value: unknown) =>
        typeof value === 'object' && value !== null && 'tag' in value && 'isVerifyError' in value,
    },
  };
});

const fixture = (overrides: Partial<DevFixture> = {}): DevFixture => ({
  name: 'Valid response',
  envelope: '{"v":1}',
  requestHash: '00ff',
  chainId: '11155111',
  minBlock: '7311925',
  ...overrides,
});

const verifyError = (tag: string) => Object.assign(new Error(tag), { tag, isVerifyError: true });

describe('runChecks', () => {
  it('reports a verified response as accepted', () => {
    const verify: Verify = jest.fn();
    expect(runChecks([fixture()], verify)).toEqual([
      { name: 'Valid response', outcome: { kind: 'accepted' } },
    ]);
  });

  it('passes exact bytes, the chain binding and no chain time to the verifier', () => {
    const verify = jest.fn<undefined, Parameters<Verify>>();
    runChecks([fixture()], verify);
    const [envelope, requestHash, binding, chainTime] = verify.mock.calls[0] ?? [];
    expect(new TextDecoder().decode(envelope)).toBe('{"v":1}');
    expect([...new Uint8Array(requestHash ?? new ArrayBuffer(0))]).toEqual([0, 255]);
    expect(binding).toMatchObject({
      tag: 'Chain',
      inner: { chainId: 11155111n, minBlock: 7311925n },
    });
    expect(chainTime).toBeUndefined();
  });

  it('uses a chain-independent binding when the fixture has no chain', () => {
    const verify = jest.fn<undefined, Parameters<Verify>>();
    runChecks([fixture({ chainId: null, minBlock: null })], verify);
    expect(verify.mock.calls[0]?.[2]).toMatchObject({ tag: 'ChainIndependent' });
  });

  it('reports each verifier error by its reason', () => {
    const verify: Verify = () => {
      throw verifyError('Expired');
    };
    expect(runChecks([fixture({ name: 'Expired' })], verify)).toEqual([
      { name: 'Expired', outcome: { kind: 'rejected', reason: 'Expired' } },
    ]);
  });

  it('treats an unexpected exception as an internal rejection, never as accepted', () => {
    const verify: Verify = () => {
      throw new TypeError('bridge failure');
    };
    expect(runChecks([fixture()], verify)).toEqual([
      { name: 'Valid response', outcome: { kind: 'rejected', reason: 'Internal' } },
    ]);
  });

  it('rejects a request hash that is not hex without calling the verifier', () => {
    const verify = jest.fn();
    expect(runChecks([fixture({ requestHash: 'zz' })], verify)).toEqual([
      { name: 'Valid response', outcome: { kind: 'rejected', reason: 'Malformed' } },
    ]);
    expect(verify).not.toHaveBeenCalled();
  });
});
