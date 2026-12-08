import { zeroHash } from 'viem';

import { fakeReader } from '../../test/fakes/reader';
import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import { eip1967ImplementationSlot, implementationChanged } from './implementation';

const proxy = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const implementation = '0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9';
const other = '0x2222222222222222222222222222222222222222';
const chain = chainById(11155111);
const word = (address: string) => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}` as const;

function access(readers: ChainReader[]): ChainAccess {
  return {
    signingPair: () => {
      const [first, second] = readers;
      return first === undefined || second === undefined ? null : [first, second];
    },
    display: () => readers,
    ensPair: () => null,
    allDown: () => false,
  };
}
const reading = (value: string) =>
  fakeReader('r', {
    storageAt: (address, slot) => {
      expect(address).toBe(proxy);
      expect(slot).toBe(eip1967ImplementationSlot);
      return Promise.resolve(word(value));
    },
  });

describe('implementationChanged', () => {
  const expected = [{ proxy, implementation }] as const;

  it('uses the EIP-1967 slot', () => {
    expect(eip1967ImplementationSlot).toBe(
      '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
    );
  });

  it('is false when both sources still show the simulated implementation', async () => {
    const result = await implementationChanged(
      access([reading(implementation), reading(implementation)]),
      chain,
      expected,
    );
    expect(result).toBe(false);
  });

  it('is true when either source shows another implementation', async () => {
    const result = await implementationChanged(
      access([reading(implementation), reading(other)]),
      chain,
      expected,
    );
    expect(result).toBe(true);
  });

  it('is true when the slot was cleared', async () => {
    const empty = fakeReader('r', {
      storageAt: () => Promise.resolve(zeroHash),
    });
    expect(await implementationChanged(access([empty, empty]), chain, expected)).toBe(true);
  });

  it('fails closed when a proxy cannot be read at all', async () => {
    const down = fakeReader('r', { storageAt: () => Promise.reject(new Error('down')) });
    expect(await implementationChanged(access([down, down]), chain, expected)).toBe(true);
  });

  it('is false with nothing to compare, without reading', async () => {
    expect(await implementationChanged(access([]), chain, [])).toBe(false);
  });
});
