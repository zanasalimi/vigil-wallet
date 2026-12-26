jest.mock('@vigil/core-ffi', () => ({ contractName: jest.fn() }));

import { contractName } from '@vigil/core-ffi';

import { permit2 } from './confirm';
import {
  currentSpenderNames,
  registrySpenderNames,
  setSpenderNames,
  spenderName,
  type SpenderNames,
} from './spenderName';

const unknown = '0x52908400098527886E0F7030069857D2E4169EE7';

const mockName = jest.mocked(contractName);

beforeEach(() => {
  mockName.mockReset();
  mockName.mockReturnValue(undefined);
});

afterEach(() => {
  setSpenderNames(registrySpenderNames);
});

describe('spenderName', () => {
  it('asks the core registry, with the chain as a bigint and a checksummed address', () => {
    mockName.mockReturnValue('Uniswap');
    expect(spenderName(unknown.toLowerCase() as typeof unknown, 8453)).toBe('Uniswap');
    expect(mockName).toHaveBeenCalledWith(8453n, unknown);
  });

  it('asks about chain 0 where the chain is not known, so only the contracts named everywhere answer', () => {
    mockName.mockReturnValue('Permit2');
    expect(spenderName(permit2)).toBe('Permit2');
    expect(mockName).toHaveBeenCalledWith(0n, permit2);
  });

  it('gives no name where the core has none, so nothing from the app itself is believed', () => {
    expect(spenderName(unknown, 1)).toBeNull();
  });

  it('gives no name for something that is not an address or when the core refuses', () => {
    expect(spenderName('0x1234', 1)).toBeNull();
    mockName.mockImplementation(() => {
      throw new Error('core unavailable');
    });
    expect(spenderName(unknown, 1)).toBeNull();
  });

  it('asks the source that is installed, and goes back to the registry when it is reset', () => {
    const fake: SpenderNames = { nameOf: (spender) => (spender === unknown ? 'Pendle' : null) };
    setSpenderNames(fake);
    expect(currentSpenderNames()).toBe(fake);
    expect(spenderName(unknown, 1)).toBe('Pendle');
    setSpenderNames(registrySpenderNames);
    expect(spenderName(unknown, 1)).toBeNull();
  });
});
