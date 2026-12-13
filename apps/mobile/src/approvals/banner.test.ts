import { copy } from '../copy/copy';
import { flaggedRows, flaggedSignature, homeBanner } from './banner';
import type { ApprovalRow } from './rows';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const usdc = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;

function row(overrides: Partial<ApprovalRow> = {}): ApprovalRow {
  return {
    key: `1|erc20|${usdc.toLowerCase()}|${spender.toLowerCase()}|`,
    chainId: 1,
    token: usdc,
    spender,
    standard: 'erc20',
    tokenId: null,
    amount: 5_000_000n,
    confirmed: true,
    revocable: true,
    tokenListed: true,
    approvedAtMs: null,
    risk: { level: 'safe', badge: 'verified', reasons: [] },
    symbol: 'USDC',
    decimals: 6,
    ...overrides,
  };
}

const red = row({ risk: { level: 'red', badge: 'hacked', reasons: [] } });
const unlimitedCaution = row({
  key: 'b',
  amount: 2n ** 255n,
  risk: { level: 'caution', badge: 'unverified', reasons: [] },
});
const limitedCaution = row({
  key: 'c',
  risk: { level: 'caution', badge: 'unverified', reasons: [] },
});

describe('flaggedRows', () => {
  it('keeps red rows, and caution rows only when they are unlimited', () => {
    expect(flaggedRows([red, unlimitedCaution, limitedCaution, row({ key: 'd' })])).toEqual([
      red,
      unlimitedCaution,
    ]);
  });
});

describe('flaggedSignature', () => {
  it('changes when the flagged set changes and not otherwise', () => {
    const one = flaggedSignature([red]);
    expect(flaggedSignature([red])).toBe(one);
    expect(flaggedSignature([red, unlimitedCaution])).not.toBe(one);
    expect(flaggedSignature([])).toBe('');
  });

  it('does not depend on the order rows arrived in', () => {
    expect(flaggedSignature([red, unlimitedCaution])).toBe(
      flaggedSignature([unlimitedCaution, red]),
    );
  });
});

describe('homeBanner', () => {
  it('is hidden with nothing flagged', () => {
    expect(homeBanner([], '')).toBeNull();
  });

  it('gives one approval its own line', () => {
    expect(homeBanner([red], '')).toEqual({
      title: copy.approvals.bannerOneTitle,
      message: copy.approvals.bannerOne('5 USDC'),
      signature: flaggedSignature([red]),
    });
  });

  it('counts several approvals', () => {
    const banner = homeBanner([red, unlimitedCaution], '');
    expect(banner?.title).toBe(copy.approvals.bannerTitle(2));
  });

  it('stays hidden after a dismissal until the flagged set changes', () => {
    const signature = flaggedSignature([red]);
    expect(homeBanner([red], signature)).toBeNull();
    expect(homeBanner([red, unlimitedCaution], signature)).not.toBeNull();
  });

  it('says unlimited for an unlimited approval', () => {
    expect(homeBanner([unlimitedCaution], '')?.message).toBe(
      copy.approvals.bannerOne('Unlimited USDC'),
    );
  });
});
