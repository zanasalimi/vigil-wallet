jest.mock('@vigil/core-ffi', () => ({ padVaults: jest.fn() }));

import * as ffi from '@vigil/core-ffi';

import { padVaults } from './padding';

const mocked = jest.mocked(ffi.padVaults);

describe('pad vaults from the core', () => {
  afterEach(() => {
    mocked.mockReset();
  });

  it('asks the core for the chain and returns checksummed addresses', () => {
    mocked.mockReturnValue([
      {
        chainId: 84532n,
        safe: '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
        delay: '0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359',
        steps: [],
      },
    ]);
    expect(padVaults(84532)).toEqual([
      {
        chainId: 84532,
        safe: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
        delay: '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
      },
    ]);
    expect(mocked).toHaveBeenCalledWith(84532n);
  });

  it('has none where the core offers none, or when it fails', () => {
    mocked.mockReturnValueOnce([]);
    expect(padVaults(1)).toEqual([]);
    mocked.mockImplementationOnce(() => {
      throw new Error('unavailable');
    });
    expect(padVaults(84532)).toEqual([]);
  });
});
