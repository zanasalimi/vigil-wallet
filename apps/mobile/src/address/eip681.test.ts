import fc from 'fast-check';

import { parsePaymentCode, type PaymentCode } from './eip681';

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
