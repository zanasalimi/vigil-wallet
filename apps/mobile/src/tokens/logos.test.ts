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

  it('shows a test network coin as the network picture alone, never as the real coin', () => {
    const logos = avatarLogos(84532, null, 'ETH');
    expect(logos.logo).toBe(avatarLogos(8453, null, 'ETH').networkLogo);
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
