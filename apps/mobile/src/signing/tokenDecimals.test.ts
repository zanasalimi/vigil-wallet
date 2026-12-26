import { encodeAbiParameters, type Address, type Hex } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import { readTokenDecimals } from './tokenDecimals';

const chain = chainById(11155111);
// The Sepolia demo token: not on any bundled list, and decimals() returns 18.
const demoToken: Address = '0xFE08e0fDedfA79975cccf8632c61579c6De280E8';
const decimalsSelector = '0x313ce567';

const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

function answering(result: () => Promise<Hex>): ChainReader {
  return fakeReader('r', {
    call: (_to, data) => (data === decimalsSelector ? result() : Promise.reject(new Error('?'))),
  });
}

function accessFor(pair: readonly [ChainReader, ChainReader] | null): ChainAccess {
  return {
    signingPair: () => pair,
    display: () => [],
    ensPair: () => null,
    allDown: () => false,
    setUserUrls: () => undefined,
    probeChainId: () => Promise.resolve({ chainId: 0, block: 0n }),
  };
}

describe('readTokenDecimals', () => {
  it('reads the decimals of a token the app has no list entry for', async () => {
    const reader = answering(() => Promise.resolve(word(18n)));
    expect(await readTokenDecimals(accessFor([reader, reader]), chain, demoToken)).toBe(18);
  });

  it('asks the token itself, with the decimals() selector', async () => {
    const seen: { to: Address; data: Hex }[] = [];
    const reader = fakeReader('r', {
      call: (to, data) => {
        seen.push({ to, data });
        return Promise.resolve(word(6n));
      },
    });
    await readTokenDecimals(accessFor([reader, reader]), chain, demoToken);
    expect(seen).toEqual([
      { to: demoToken, data: decimalsSelector },
      { to: demoToken, data: decimalsSelector },
    ]);
  });

  it('gives up when the two sources disagree, because the amount depends on it', async () => {
    const six = answering(() => Promise.resolve(word(6n)));
    const eighteen = answering(() => Promise.resolve(word(18n)));
    expect(await readTokenDecimals(accessFor([six, eighteen]), chain, demoToken)).toBeNull();
  });

  it('gives up when one source cannot answer', async () => {
    const up = answering(() => Promise.resolve(word(18n)));
    const down = answering(() => Promise.reject(new Error('down')));
    expect(await readTokenDecimals(accessFor([up, down]), chain, demoToken)).toBeNull();
  });

  it('gives up on a value that is not a sane decimals count', async () => {
    const huge = answering(() => Promise.resolve(word(255n)));
    const junk = answering(() => Promise.resolve('0x'));
    expect(await readTokenDecimals(accessFor([huge, huge]), chain, demoToken)).toBeNull();
    expect(await readTokenDecimals(accessFor([junk, junk]), chain, demoToken)).toBeNull();
  });

  it('gives up when no pair of sources is available', async () => {
    expect(await readTokenDecimals(accessFor(null), chain, demoToken)).toBeNull();
  });
});
