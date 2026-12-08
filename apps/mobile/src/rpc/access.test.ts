import { chainById } from '../chains/chains';
import { fakeReader } from '../../test/fakes/reader';
import { createChainAccess } from './access';

const sepolia = chainById(11155111);

function setup() {
  const made: string[] = [];
  const access = createChainAccess({
    now: () => 0,
    makeReader: (_chain, url) => {
      made.push(url);
      return fakeReader(url, {
        head: () =>
          url.includes('ethpandaops')
            ? Promise.reject(new Error('down'))
            : Promise.resolve({ number: 1n, timestamp: 1n, baseFeePerGas: 1n }),
      });
    },
  });
  return { access, made };
}

describe('createChainAccess', () => {
  it('gives two built-in readers for reads that gate signing', () => {
    const { access } = setup();
    const pair = access.signingPair(sepolia);
    expect(pair?.map((reader) => reader.url).sort()).toEqual([
      'https://ethereum-sepolia-rpc.publicnode.com',
      'https://rpc.sepolia.ethpandaops.io',
    ]);
  });

  it('reuses a reader for the same endpoint', () => {
    const { access, made } = setup();
    access.signingPair(sepolia);
    access.signingPair(sepolia);
    expect(made).toHaveLength(2);
  });

  it('takes an endpoint out after three failed calls and then has no signing pair', async () => {
    const { access } = setup();
    const failing = access
      .signingPair(sepolia)
      ?.find((reader) => reader.url.includes('ethpandaops'));
    for (let i = 0; i < 3; i += 1) await failing?.head().catch(() => undefined);
    expect(access.signingPair(sepolia)).toBeNull();
    expect(access.display(sepolia, 2)).toHaveLength(1);
    expect(access.allDown(sepolia)).toBe(false);
  });

  it('uses the registry chain of the mode for names', () => {
    const { access } = setup();
    expect(access.ensPair('testnet')?.every((reader) => reader.url.includes('sepolia'))).toBe(true);
  });
});
