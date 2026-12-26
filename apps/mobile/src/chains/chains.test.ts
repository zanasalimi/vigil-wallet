import {
  chainById,
  chainsForMode,
  classifyChain,
  defaultChain,
  nativeInfo,
  supportedChains,
} from './chains';

describe('supported chains', () => {
  it('gives every chain a whole-second block time that matches its blocks per day', () => {
    const times = Object.fromEntries(
      supportedChains.map((chain) => [chain.id, chain.blockTimeSecs]),
    );
    expect(times).toEqual({
      1: 12,
      11155111: 12,
      8453: 2,
      84532: 2,
      10: 2,
      11155420: 2,
      137: 2,
      80002: 2,
      42161: 1,
      421614: 1,
    });
    for (const chain of supportedChains) {
      expect(Number.isInteger(chain.blockTimeSecs)).toBe(true);
      expect(Math.ceil(86_400 / chain.blocksPerDay)).toBe(chain.blockTimeSecs);
    }
  });

  it('lists exactly the ten chains of the contract', () => {
    expect(supportedChains.map((chain) => chain.id).sort((a, b) => a - b)).toEqual(
      [1, 10, 137, 8453, 42161, 80002, 84532, 421614, 11155111, 11155420].sort((a, b) => a - b),
    );
  });

  it('puts Sepolia first in testnet mode and Ethereum first in mainnet mode', () => {
    expect(chainsForMode('testnet')[0]?.name).toBe('Sepolia');
    expect(chainsForMode('mainnet')[0]?.name).toBe('Ethereum');
    expect(defaultChain('testnet').id).toBe(11155111);
  });

  it('keeps five chains in each mode', () => {
    expect(chainsForMode('testnet')).toHaveLength(5);
    expect(chainsForMode('mainnet')).toHaveLength(5);
  });

  it('has at least two built-in https endpoints per chain', () => {
    for (const chain of supportedChains) {
      expect(chain.rpcUrls.length).toBeGreaterThanOrEqual(2);
      for (const url of chain.rpcUrls) expect(url.startsWith('https://')).toBe(true);
    }
  });

  // A pair that holds an endpoint which refuses every request can never agree, so the read
  // fails as if the phone were offline however healthy the other source is.
  it('leaves out the Base Sepolia gateway that turns every request away', () => {
    expect(chainById(84532).rpcUrls).not.toContain('https://base-sepolia-public.nodies.app');
  });

  it('uses POL on Polygon and ETH elsewhere', () => {
    expect(nativeInfo(chainById(80002)).symbol).toBe('POL');
    expect(nativeInfo(chainById(137)).symbol).toBe('POL');
    expect(nativeInfo(chainById(8453)).symbol).toBe('ETH');
  });

  it('marks OP-stack and Arbitrum fee models', () => {
    expect(chainById(8453).feeModel).toBe('op-stack');
    expect(chainById(11155420).feeModel).toBe('op-stack');
    expect(chainById(42161).feeModel).toBe('arbitrum');
    expect(chainById(1).feeModel).toBe('standard');
  });
});

describe('classifyChain', () => {
  it('accepts a chain of the current mode', () => {
    expect(classifyChain(11155111, 'testnet')).toEqual({ kind: 'ok', chain: chainById(11155111) });
  });

  it('separates a chain of the other mode from an unknown one', () => {
    expect(classifyChain(8453, 'testnet')).toEqual({ kind: 'other-mode', chain: chainById(8453) });
    expect(classifyChain(56, 'testnet')).toEqual({ kind: 'unknown' });
    expect(classifyChain(0, 'mainnet')).toEqual({ kind: 'unknown' });
  });
});

describe('block cadence', () => {
  it('has a positive block count per day for every chain', () => {
    for (const chain of supportedChains) expect(chain.blocksPerDay).toBeGreaterThan(0);
  });
});
