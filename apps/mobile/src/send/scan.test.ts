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

  it('refuses a token it does not list rather than paying in the native coin', () => {
    const unknown = '0x3333333333333333333333333333333333333333';
    expect(
      interpretScan(`ethereum:${unknown}@11155111/transfer?address=${to}&uint256=5`, 'testnet'),
    ).toEqual({
      kind: 'error',
      message:
        "This code asks for a token Vigil doesn't list. Ask the sender for a new code, or add the token first.",
    });
  });
});

describe('interpretScan amounts', () => {
  it('fills a native amount without thousands separators', () => {
    expect(interpretScan(`ethereum:${to}?value=1e21`, 'testnet')).toMatchObject({
      kind: 'send',
      prefill: { recipient: to, amountText: '1000' },
    });
  });

  it('fills a listed token and its amount at the token decimals', () => {
    const usdc = '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238';
    const result = interpretScan(
      `ethereum:${usdc}@11155111/transfer?address=${to}&uint256=1500000000000`,
      'testnet',
    );
    expect(result).toMatchObject({
      kind: 'send',
      chainId: 11155111,
      prefill: { recipient: to, amountText: '1500000' },
    });
    expect(result.kind === 'send' && result.prefill.token?.toLowerCase()).toBe(usdc);
  });
});

describe('interpretScan keeps a token code bound to its token', () => {
  const usdc = '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238';

  // A token code that loses its token lands on the send screen with the native coin selected
  // and the recipient filled in, so the amount the person types is paid in the wrong asset.
  function boundToToken(raw: string): boolean {
    const result = interpretScan(raw, 'testnet');
    if (result.kind !== 'send') return result.kind === 'error';
    return result.prefill.token?.toLowerCase() === usdc;
  }

  it('keeps a listed token when the code names no amount', () => {
    expect(boundToToken(`ethereum:${usdc}@11155111/transfer?address=${to}`)).toBe(true);
  });

  it('does not drop a token code that names no network', () => {
    expect(boundToToken(`ethereum:${usdc}/transfer?address=${to}&uint256=1500000`)).toBe(true);
  });
});
