import { encodeAbiParameters, type Address, type Hex } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import type { ReaderPair } from '../rpc/access';
import { permit2 } from './confirm';
import { readPermit2Allowance, readPermit2Nonce } from './permitNonce';

const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';

const answer = (nonce: bigint): Hex =>
  encodeAbiParameters(
    [{ type: 'uint160' }, { type: 'uint48' }, { type: 'uint48' }],
    [5n, 9_999, Number(nonce)],
  );

const pairOf = (first: (to: Address) => Promise<Hex>, second: () => Promise<Hex>): ReaderPair => [
  fakeReader('a', { call: first }),
  fakeReader('b', { call: second }),
];

describe('readPermit2Allowance', () => {
  const data: Hex = '0x927da105';

  it('returns the answer exactly as the node sent it when both sources agree', async () => {
    const pair = pairOf(
      () => Promise.resolve(answer(7n)),
      () => Promise.resolve(answer(7n)),
    );
    expect(await readPermit2Allowance(pair, data)).toBe(answer(7n));
  });

  it('gives no answer when the sources differ or one fails', async () => {
    const differ = pairOf(
      () => Promise.resolve(answer(7n)),
      () => Promise.resolve(answer(8n)),
    );
    expect(await readPermit2Allowance(differ, data)).toBeNull();
    const down = pairOf(
      () => Promise.reject(new Error('down')),
      () => Promise.resolve(answer(7n)),
    );
    expect(await readPermit2Allowance(down, data)).toBeNull();
  });
});

describe('readPermit2Nonce', () => {
  it('reads the nonce from Permit2 when both sources agree', async () => {
    const calls: string[] = [];
    const pair = pairOf(
      (to) => {
        calls.push(to);
        return Promise.resolve(answer(41n));
      },
      () => Promise.resolve(answer(41n)),
    );
    expect(await readPermit2Nonce(pair, owner, token, spender)).toBe(41n);
    expect(calls).toEqual([permit2]);
  });

  it('gives no answer when the sources disagree', async () => {
    const pair = pairOf(
      () => Promise.resolve(answer(41n)),
      () => Promise.resolve(answer(40n)),
    );
    expect(await readPermit2Nonce(pair, owner, token, spender)).toBeNull();
  });

  it('gives no answer when a source fails or sends something unreadable', async () => {
    const down = pairOf(
      () => Promise.reject(new Error('down')),
      () => Promise.resolve(answer(1n)),
    );
    expect(await readPermit2Nonce(down, owner, token, spender)).toBeNull();
    const junk = pairOf(
      () => Promise.resolve('0x12'),
      () => Promise.resolve('0x12'),
    );
    expect(await readPermit2Nonce(junk, owner, token, spender)).toBeNull();
  });
});
