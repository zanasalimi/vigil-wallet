import { dappLogo } from './dappLogos';

describe('dappLogo', () => {
  it.each(['app.uniswap.org', 'uniswap.org', 'aave.com', 'opensea.io', 'app.1inch.io', 'curve.fi'])(
    'has a face for %s',
    (host) => {
      expect(dappLogo(host)).toBeDefined();
    },
  );

  it('ignores case and spaces', () => {
    expect(dappLogo(' App.Uniswap.ORG ')).toBeDefined();
  });

  it.each(['app.uniswap.org.evil.xyz', 'notuniswap.org', 'uniswap-claim.xyz', 'example.com', ''])(
    'gives a look-alike or stranger no face: %s',
    (host) => {
      expect(dappLogo(host)).toBeUndefined();
    },
  );
});
