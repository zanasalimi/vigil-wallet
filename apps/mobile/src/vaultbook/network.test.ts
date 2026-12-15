import { vaultChainId, vaultNetwork } from './network';

describe('vaultNetwork', () => {
  it('names the test network vaults run on, with its coin', () => {
    expect(vaultChainId).toBe(84532);
    expect(vaultNetwork()).toEqual({
      name: 'Base Sepolia',
      test: true,
      symbol: 'ETH',
      decimals: 18,
    });
  });
});
