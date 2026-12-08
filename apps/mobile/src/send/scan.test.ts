import { interpretScan } from './scan';

const to = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

describe('interpretScan', () => {
  it('reads a bare address', () => {
    expect(interpretScan(to, 'testnet')).toMatchObject({
      kind: 'send',
      prefill: { recipient: to },
    });
  });

  it('turns an amount in wei into a decimal text', () => {
    const result = interpretScan(`ethereum:${to}@11155111?value=1500000000000000000`, 'testnet');
    expect(result).toMatchObject({
      kind: 'send',
      chainId: 11155111,
      prefill: { recipient: to, amountText: '1.5' },
    });
  });

  it('tells the user when the code is for the other mode', () => {
    const result = interpretScan(`ethereum:${to}@1`, 'testnet');
    expect(result).toEqual({
      kind: 'error',
      message: 'This code is for Ethereum, a mainnet. Turn on mainnet in Settings to use it.',
    });
    expect(interpretScan(`ethereum:${to}@11155111`, 'mainnet')).toMatchObject({
      kind: 'error',
      message: expect.stringContaining('a test network') as string,
    });
  });

  it('refuses a network Vigil does not support', () => {
    expect(interpretScan(`ethereum:${to}@424242`, 'testnet')).toEqual({
      kind: 'error',
      message: "This code is for a network Vigil doesn't support.",
    });
  });

  it('hands a WalletConnect pairing code on without reading it', () => {
    expect(interpretScan('wc:abc@2?relay=x', 'testnet')).toEqual({
      kind: 'walletconnect',
      uri: 'wc:abc@2?relay=x',
    });
  });

  it('says so when fee fields were dropped', () => {
    expect(interpretScan(`ethereum:${to}?gas=21000`, 'testnet')).toMatchObject({
      kind: 'send',
      note: 'Vigil sets the network fee itself. Fee values in the code were ignored.',
    });
  });

  it('rejects anything else with a plain message', () => {
    expect(interpretScan('https://example.com', 'testnet')).toEqual({
      kind: 'error',
      message: "This code isn't an address, payment request or WalletConnect code.",
    });
  });

  it('ignores the amount of a token it does not know', () => {
    const unknown = '0x3333333333333333333333333333333333333333';
    const result = interpretScan(
      `ethereum:${unknown}@11155111/transfer?address=${to}&uint256=5`,
      'testnet',
    );
    expect(result).toMatchObject({ kind: 'send', prefill: { recipient: to } });
    expect(result).not.toHaveProperty('prefill.amountText');
  });
});
