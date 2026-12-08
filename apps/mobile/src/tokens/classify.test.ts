import { classifyToken, type TokenFacts } from './classify';

const usdc: TokenFacts = {
  chainId: 1,
  address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  symbol: 'USDC',
  name: 'USD Coin',
  decimals: 6,
};
const stranger = '0x1111111111111111111111111111111111111111';

describe('classifyToken', () => {
  it('shows a listed token with its list name', () => {
    expect(
      classifyToken({ ...usdc, address: usdc.address.toLowerCase() }, undefined),
    ).toMatchObject({
      visible: true,
      reason: null,
      listed: true,
      symbol: 'USDC',
      name: 'USD Coin',
    });
  });

  it('hides an unlisted token and sanitises its name', () => {
    const result = classifyToken(
      { chainId: 1, address: stranger, symbol: 'FOO', name: 'Foo\u202EBar', decimals: 18 },
      undefined,
    );
    expect(result).toMatchObject({ visible: false, reason: 'unlisted', listed: false });
    expect(result.name).toBe('Foo\u27e8U+202E\u27e9Bar');
  });

  it('labels a token that copies a listed symbol on the same network', () => {
    const result = classifyToken({ ...usdc, address: stranger }, undefined);
    expect(result).toMatchObject({ visible: false, reason: 'lookalike', lookalikeOf: 'USDC' });
  });

  it('catches lookalikes made of other scripts and zero-width characters', () => {
    expect(
      classifyToken({ ...usdc, address: stranger, symbol: 'U\u0405D\u0421' }, undefined).reason,
    ).toBe('lookalike');
    expect(
      classifyToken({ ...usdc, address: stranger, symbol: 'US\u200BDC', name: 'x' }, undefined)
        .reason,
    ).toBe('lookalike');
  });

  it('does not treat the same symbol on a different network as a lookalike', () => {
    expect(
      classifyToken(
        { chainId: 10, address: stranger, symbol: 'DAI', name: 'Some DAI', decimals: 18 },
        undefined,
      ).reason,
    ).toBe('unlisted');
  });

  it('replaces a suspicious name and keeps the raw one for the detail screen only', () => {
    const result = classifyToken(
      {
        chainId: 1,
        address: stranger,
        symbol: 'visit-claim.xyz',
        name: 'Claim rewards',
        decimals: 18,
      },
      undefined,
    );
    expect(result).toMatchObject({ visible: false, reason: 'suspicious', listed: false });
    expect(result.displayName).toBe('Suspicious token');
    expect(result.rawName).toBe('Claim rewards');
  });

  it('marks tokens with unreadable decimals', () => {
    expect(classifyToken({ ...usdc, decimals: 77 }, undefined)).toMatchObject({
      reason: 'unreadable',
      visible: false,
    });
  });

  it('lets the user override visibility either way', () => {
    expect(classifyToken(usdc, 'hidden').visible).toBe(false);
    expect(
      classifyToken(
        { chainId: 1, address: stranger, symbol: 'FOO', name: 'Foo', decimals: 18 },
        'shown',
      ).visible,
    ).toBe(true);
  });

  it('never lets an unreadable token be shown', () => {
    expect(classifyToken({ ...usdc, address: stranger, decimals: 99 }, 'shown').visible).toBe(
      false,
    );
  });
});
