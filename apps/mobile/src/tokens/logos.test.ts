import { avatarLogos } from './logos';

const usdcOnBase = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const stranger = '0x1111111111111111111111111111111111111111';

describe('avatarLogos', () => {
  it('gives the native coin its logo and no badge on Ethereum', () => {
    const logos = avatarLogos(1, null, 'ETH');
    expect(logos.logo).toBeDefined();
    expect(logos.networkLogo).toBeUndefined();
  });

  it('badges a coin that lives on another network', () => {
    expect(avatarLogos(8453, null, 'ETH').networkLogo).toBeDefined();
    expect(avatarLogos(11155111, null, 'ETH').networkLogo).toBeUndefined();
  });

  it('shows the native coin of a layer two with its own logo and the network as a badge, test or not', () => {
    const ether = avatarLogos(1, null, 'ETH').logo;
    for (const chainId of [8453, 84532, 42161, 421614, 10, 11155420]) {
      const logos = avatarLogos(chainId, null, 'ETH');
      expect(logos.logo).toBe(ether);
      expect(logos.networkLogo).toBeDefined();
    }
  });

  it('adds no badge where the coin and the network share one picture', () => {
    const logos = avatarLogos(137, null, 'POL');
    expect(logos.logo).toBeDefined();
    expect(logos.networkLogo).toBeUndefined();
  });

  it('gives a listed token its logo', () => {
    expect(avatarLogos(8453, usdcOnBase, 'USDC').logo).toBeDefined();
  });

  it('never lends a logo to an unlisted token that shares a listed symbol', () => {
    expect(avatarLogos(8453, stranger, 'USDC').logo).toBeUndefined();
  });

  it('draws no logo for a symbol the app has no picture of', () => {
    expect(avatarLogos(1, null, 'XYZ').logo).toBeUndefined();
  });
});
