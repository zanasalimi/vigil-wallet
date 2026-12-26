import { fakeReader } from '../../test/fakes/reader';
import type { ChainAccess } from '../rpc/access';
import { blockGasLimitFallback, readSigningHead } from './head';

const node = (url: string, timestamp: bigint, baseFeePerGas: bigint) =>
  fakeReader(url, {
    head: () => Promise.resolve({ number: 1n, timestamp, baseFeePerGas }),
  });

function accessOf(first: ReturnType<typeof node>, second: ReturnType<typeof node>): ChainAccess {
  return {
    signingPair: () => [first, second],
    display: () => [],
    ensPair: () => null,
    allDown: () => false,
    setUserUrls: () => undefined,
    probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
  };
}

describe('readSigningHead', () => {
  it('takes the lower base fee, for the tighter fee bound, and the newer time', async () => {
    const access = accessOf(node('a', 100n, 50n), node('b', 90n, 7n));
    expect(await readSigningHead(access, 11155111)).toEqual({
      baseFeePerGas: 7n,
      gasLimit: blockGasLimitFallback,
      timestamp: 100n,
    });
  });

  it('uses the reader that answers', async () => {
    const access = accessOf(fakeReader('a'), node('b', 90n, 7n));
    expect(await readSigningHead(access, 11155111)).toMatchObject({ timestamp: 90n });
  });

  it('gives null when neither answers', async () => {
    const access = accessOf(fakeReader('a'), fakeReader('b'));
    expect(await readSigningHead(access, 11155111)).toBeNull();
  });
});
