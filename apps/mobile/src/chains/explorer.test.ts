import { explorerTxUrl } from './explorer';

const hash = `0x${'a'.repeat(64)}`;

describe('explorerTxUrl', () => {
  it('points at the transaction on the network explorer', () => {
    expect(explorerTxUrl(11155111, hash)).toBe(`https://sepolia.etherscan.io/tx/${hash}`);
  });

  it('gives nothing for a network it does not know', () => {
    expect(explorerTxUrl(999_999, hash)).toBeNull();
  });
});
