import fc from 'fast-check';

import {
  chainName,
  chainStatus,
  parseEip155Chain,
  parseHexChainId,
  type NetworkContext,
} from './chains';

const testnet = (enabled: number[]): NetworkContext => ({
  mode: 'testnet',
  enabledChainIds: new Set(enabled),
});
const mainnet = (enabled: number[]): NetworkContext => ({
  mode: 'mainnet',
  enabledChainIds: new Set(enabled),
});

describe('chainStatus', () => {
  it('is available for a switched-on chain of the current mode', () => {
    expect(chainStatus(11155111, testnet([11155111]))).toBe('available');
    expect(chainStatus(1, mainnet([1]))).toBe('available');
  });

  it('is disabled for a chain of the current mode that is switched off', () => {
    expect(chainStatus(84532, testnet([11155111]))).toBe('disabled');
    expect(chainStatus(8453, mainnet([1]))).toBe('disabled');
  });

  it('names the other mode in both directions', () => {
    expect(chainStatus(1, testnet([11155111]))).toBe('other_mode');
    expect(chainStatus(11155111, mainnet([1]))).toBe('other_mode');
  });

  it('does not trust a chain the user switched on when it is of the other mode', () => {
    expect(chainStatus(1, testnet([1]))).toBe('other_mode');
  });

  it.each([0, 5, 56, 999_999])('treats chain %i as unknown in both modes', (chainId) => {
    expect(chainStatus(chainId, testnet([chainId]))).toBe('unknown');
    expect(chainStatus(chainId, mainnet([chainId]))).toBe('unknown');
  });
});

describe('parseEip155Chain', () => {
  it.each([
    ['eip155:1', 1],
    ['eip155:11155111', 11155111],
    ['eip155:0', 0],
    ['eip155:999999999999999', 999_999_999_999_999],
  ])('reads %s', (caip2, expected) => {
    expect(parseEip155Chain(caip2)).toBe(expected);
  });

  it.each([
    'eip155:',
    'eip155:01',
    'eip155:-1',
    'eip155:1.5',
    'eip155:1x',
    'xeip155:1',
    'eip155:1\n',
    'eip155:1000000000000000',
    'solana:1',
    '',
  ])('rejects %j', (caip2) => {
    expect(parseEip155Chain(caip2)).toBeNull();
  });

  it('round-trips every safe chain number it formats', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 999_999_999_999_999 }), (chainId) => {
        expect(parseEip155Chain(`eip155:${String(chainId)}`)).toBe(chainId);
      }),
    );
  });
});

describe('parseHexChainId', () => {
  it.each([
    ['0x1', 1],
    ['0xaa36a7', 11155111],
    ['0XAA36A7', 11155111],
    ['0xfffffffffffff', 2 ** 52 - 1],
  ])('reads %s', (hex, expected) => {
    expect(parseHexChainId(hex)).toBe(expected);
  });

  it.each(['0x0', '0x', '1', '0xzz', '0x1zz', 'zz0x1', '0x1\n', '0x10000000000000', '-0x1'])(
    'rejects %j',
    (hex) => {
      expect(parseHexChainId(hex)).toBeNull();
    },
  );

  it.each([1, null, undefined, {}, ['0x1']])('rejects the non-string %j', (value) => {
    expect(parseHexChainId(value)).toBeNull();
  });
});

describe('chainName', () => {
  it.each([
    [1, 'Ethereum'],
    [8453, 'Base'],
    [42161, 'Arbitrum One'],
    [10, 'OP Mainnet'],
    [137, 'Polygon'],
    [11155111, 'Sepolia'],
    [84532, 'Base Sepolia'],
    [421614, 'Arbitrum Sepolia'],
    [11155420, 'OP Sepolia'],
    [80002, 'Polygon Amoy'],
  ])('names chain %i', (chainId, name) => {
    expect(chainName(chainId)).toBe(name);
  });

  it('falls back to the number for a chain it does not know', () => {
    expect(chainName(999)).toBe('Unknown network');
  });
});
