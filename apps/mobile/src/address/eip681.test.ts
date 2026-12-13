import fc from 'fast-check';

import { depositCode, parsePaymentCode, type PaymentCode } from './eip681';

const to = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const token = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const rejected = { kind: 'rejected' } as const;

describe('parsePaymentCode', () => {
  it('accepts a plain address', () => {
    expect(parsePaymentCode(to)).toEqual<PaymentCode>({
      kind: 'payment',
      recipient: to,
      ignoredFees: false,
    });
  });

  it('accepts a native request with chain and value', () => {
    expect(
      parsePaymentCode(`ethereum:${to}@11155111?value=1000000000000000000`),
    ).toEqual<PaymentCode>({
      kind: 'payment',
      recipient: to,
      chainId: 11155111,
      value: 10n ** 18n,
      ignoredFees: false,
    });
  });

  it('accepts the pay- prefix and an ENS name', () => {
    expect(parsePaymentCode('ethereum:pay-ali.eth@1')).toEqual<PaymentCode>({
      kind: 'payment',
      recipient: 'ali.eth',
      chainId: 1,
      ignoredFees: false,
    });
  });

  it('accepts a token transfer', () => {
    expect(
      parsePaymentCode(`ethereum:${token}@1/transfer?address=${to}&uint256=2500000`),
    ).toEqual<PaymentCode>({
      kind: 'payment',
      recipient: to,
      token,
      chainId: 1,
      value: 2500000n,
      ignoredFees: false,
    });
  });

  it('accepts exponent form only when the result is an exact integer', () => {
    expect(parsePaymentCode(`ethereum:${to}?value=2.5e18`)).toMatchObject({
      value: 25n * 10n ** 17n,
    });
    expect(parsePaymentCode(`ethereum:${to}?value=1e18`)).toMatchObject({ value: 10n ** 18n });
    expect(parsePaymentCode(`ethereum:${to}?value=1.5e0`)).toEqual(rejected);
    expect(parsePaymentCode(`ethereum:${to}?value=1e-3`)).toEqual(rejected);
  });

  it('ignores fee parameters and says so', () => {
    expect(
      parsePaymentCode(`ethereum:${to}?value=5&gasPrice=999999999999&gas=21000&gasLimit=1`),
    ).toEqual<PaymentCode>({
      kind: 'payment',
      recipient: to,
      value: 5n,
      ignoredFees: true,
    });
  });

  it('hands a WalletConnect pairing URI to its own flow', () => {
    expect(parsePaymentCode('wc:abc@2?relay-protocol=irn&symKey=xyz')).toEqual({
      kind: 'walletconnect',
      uri: 'wc:abc@2?relay-protocol=irn&symKey=xyz',
    });
  });

  it.each([
    ['another function', `ethereum:${token}/approve?address=${to}&uint256=1`],
    ['transferFrom', `ethereum:${token}/transferFrom?address=${to}`],
    ['unknown parameter', `ethereum:${to}?value=1&foo=bar`],
    ['duplicate parameter', `ethereum:${to}?value=1&value=2`],
    ['value on a transfer', `ethereum:${token}/transfer?address=${to}&value=1`],
    ['missing transfer recipient', `ethereum:${token}/transfer?uint256=1`],
    ['token given as a name', `ethereum:usdc.eth/transfer?address=${to}`],
    ['non-decimal value', `ethereum:${to}?value=0x10`],
    ['negative value', `ethereum:${to}?value=-1`],
    ['non-ASCII outside a name', `ethereum:${to}?value=\u0661`],
    ['percent escapes', `ethereum:${to}?value=%31`],
    ['bad chain', `ethereum:${to}@abc`],
    ['chain with sign', `ethereum:${to}@-1`],
    ['bad address', 'ethereum:0x1234'],
    ['empty', ''],
    ['wrong scheme', `bitcoin:${to}`],
    ['fragment', `ethereum:${to}#frag`],
  ])('rejects %s', (_label, text) => {
    expect(parsePaymentCode(text)).toEqual(rejected);
  });

  it('rejects a bad checksum', () => {
    expect(parsePaymentCode(`ethereum:${to.slice(0, -1)}D`)).toEqual(rejected);
  });

  it('rejects payloads over 2,048 bytes', () => {
    expect(parsePaymentCode(`ethereum:${to}?value=1${'&gas=1'.repeat(400)}`)).toEqual(rejected);
  });

  it('never throws and only returns valid recipients', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (text) => {
        const result = parsePaymentCode(text);
        if (result.kind === 'payment') {
          expect(result.recipient.length).toBeGreaterThan(0);
        }
      }),
    );
    fc.assert(
      fc.property(fc.stringMatching(/^ethereum:[0-9a-fA-Fx.@/?&=a-z_-]{0,120}$/), (text) => {
        expect(() => parsePaymentCode(text)).not.toThrow();
      }),
    );
  });
});

describe('parsePaymentCode number and shape boundaries', () => {
  const paymentValue = (value: string): bigint | undefined => {
    const code = parsePaymentCode(`ethereum:${to}?value=${value}`);
    return code.kind === 'payment' ? code.value : undefined;
  };

  it.each([
    ['1.5e1', 15n],
    ['1.55e2', 155n],
    ['2.0e0', 2n],
    ['1.00e0', 1n],
    ['1e0', 1n],
    ['1e78', 10n ** 78n],
    ['25e18', 25n * 10n ** 18n],
  ])('reads %s as the exact integer %s', (text, expected) => {
    expect(paymentValue(text)).toBe(expected);
  });

  it.each(['1.5', '1.0', '2.5e0', '1.50e0', '1.05e0', '1e79', '1e100', 'e5', '1e', '.5e1', '-1'])(
    'rejects the inexact or malformed value %s',
    (text) => {
      expect(parsePaymentCode(`ethereum:${to}?value=${text}`)).toEqual(rejected);
    },
  );

  it.each(['0', '00', '-1', '1e3', '0x10', '12345678901', 'abc', ''])(
    'rejects the chain id %j',
    (chain) => {
      expect(parsePaymentCode(`ethereum:${to}@${chain}`)).toEqual(rejected);
    },
  );

  it('keeps the largest ten-digit chain id', () => {
    expect(parsePaymentCode(`ethereum:${to}@9999999999`)).toMatchObject({ chainId: 9_999_999_999 });
  });

  it('rejects a name with a colon in it', () => {
    expect(parsePaymentCode('ethereum:a:b.eth')).toEqual(rejected);
  });

  it('reads a plain ENS name', () => {
    expect(parsePaymentCode('ethereum:sara.eth')).toMatchObject({ recipient: 'sara.eth' });
  });

  it('trims the whitespace around a pasted code', () => {
    expect(parsePaymentCode(`  \n${to}\t`)).toMatchObject({ kind: 'payment', recipient: to });
    expect(parsePaymentCode(` ethereum:${to} `)).toMatchObject({ kind: 'payment' });
  });

  it('accepts exactly 2048 bytes and rejects one more', () => {
    expect(parsePaymentCode(`wc:${'a'.repeat(2045)}`)).toMatchObject({ kind: 'walletconnect' });
    expect(parsePaymentCode(`wc:${'a'.repeat(2046)}`)).toEqual(rejected);
  });

  it('counts bytes, not characters', () => {
    expect(parsePaymentCode(`wc:${'é'.repeat(1023)}`)).toEqual(rejected);
  });

  describe('ERC-20 transfer', () => {
    const transfer = (query: string): PaymentCode =>
      parsePaymentCode(`ethereum:${token}/transfer?${query}`);

    it('accepts a transfer with no amount and leaves the amount unset', () => {
      const code = transfer(`address=${to}`);
      expect(code).toMatchObject({ kind: 'payment', recipient: to, token });
      expect(code).not.toHaveProperty('value');
    });

    it.each(['abc', '1.5', '-1', ''])('rejects the amount %j', (amount) => {
      expect(transfer(`address=${to}&uint256=${amount}`)).toEqual(rejected);
    });

    it('reports gas fields it dropped', () => {
      expect(transfer(`address=${to}&uint256=5&gasLimit=21000`)).toMatchObject({
        ignoredFees: true,
      });
    });

    it('reports no dropped fees when there were none', () => {
      expect(transfer(`address=${to}&uint256=5`)).toMatchObject({ ignoredFees: false });
    });

    it('rejects a parameter with no equals sign even when it ends like a known key', () => {
      expect(transfer('address.&uint256=1')).toEqual(rejected);
    });
  });
});

describe('depositCode', () => {
  it('names the chain, so a wallet on another network can refuse it', () => {
    const code = depositCode(to, 84532);
    expect(code).toBe(`ethereum:${to}@84532`);
    expect(parsePaymentCode(code)).toEqual<PaymentCode>({
      kind: 'payment',
      recipient: to,
      chainId: 84532,
      ignoredFees: false,
    });
  });
});
