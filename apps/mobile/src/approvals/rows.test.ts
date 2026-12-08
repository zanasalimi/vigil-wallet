import {
  ageText,
  amountText,
  badgeCopy,
  compareRows,
  filterRows,
  isUnlimited,
  riskOf,
  titleOf,
  unverifiedTokenFlag,
  type ApprovalRow,
} from './rows';

const day = 86_400_000;
const now = 1_800_000_000_000;
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const max = 2n ** 256n - 1n;

function risk(
  reasons: string[],
  level: 'safe' | 'caution' | 'red' = 'caution',
  kind: 'eoa' | 'contract' = 'contract',
) {
  return { spender, level, kind, reasons } as const;
}

describe('riskOf', () => {
  it('shows Not a contract, Reported and Hacked as danger', () => {
    expect(riskOf(risk(['spender_is_eoa'], 'red', 'eoa'), now - day, now, 0)).toMatchObject({
      level: 'red',
      badge: 'not_a_contract',
    });
    expect(riskOf(risk(['phishing_address'], 'red'), now - day, now, 0).badge).toBe('reported');
    expect(riskOf(risk(['hack_flag_red'], 'red'), now - day, now, 0).badge).toBe('hacked');
  });

  it('shows the most severe single badge', () => {
    const entry = risk(['spender_unknown', 'phishing_address', 'spender_is_eoa'], 'red');
    expect(riskOf(entry, now - day, now, 0).badge).toBe('reported');
  });

  it('maps cautions to Unverified and New', () => {
    expect(riskOf(risk(['spender_unknown', 'unverified_contract']), now - day, now, 0).badge).toBe(
      'unverified',
    );
    expect(riskOf(risk(['spender_young']), now - day, now, 0).badge).toBe('new');
  });

  it('says Not checked for an incomplete check, with the caution level kept', () => {
    expect(riskOf(risk(['risk_incomplete']), now - day, now, 0)).toMatchObject({
      level: 'caution',
      badge: 'not_checked',
    });
  });

  it('marks a safe spender Old after 90 days', () => {
    expect(riskOf(risk([], 'safe'), now - 89 * day, now, 0)).toMatchObject({
      level: 'safe',
      badge: 'verified',
    });
    expect(riskOf(risk([], 'safe'), now - 90 * day, now, 0)).toMatchObject({
      level: 'caution',
      badge: 'old',
    });
  });

  it('says Not checked with no data, and when the data is over seven days old', () => {
    expect(riskOf(undefined, now - day, now, 0)).toEqual({
      level: 'unknown',
      badge: 'not_checked',
      reasons: [],
    });
    expect(riskOf(risk(['phishing_address'], 'red'), now - day, now, 8 * day).badge).toBe(
      'not_checked',
    );
  });

  it('keeps unknown reason codes visible as a caution', () => {
    expect(riskOf(risk(['brand_new_code']), now - day, now, 0).level).toBe('caution');
  });
});

function row(overrides: Partial<ApprovalRow>): ApprovalRow {
  return {
    key: 'k',
    chainId: 1,
    token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    spender,
    standard: 'erc20',
    tokenId: null,
    amount: 5n,
    confirmed: true,
    revocable: true,
    tokenListed: true,
    approvedAtMs: now - day,
    risk: { level: 'safe', badge: 'verified', reasons: [] },
    symbol: 'USDC',
    decimals: 6,
    ...overrides,
  };
}

describe('isUnlimited', () => {
  it('uses 2^255 for tokens and 2^159 for Permit2', () => {
    expect(isUnlimited(row({ amount: 2n ** 255n }))).toBe(true);
    expect(isUnlimited(row({ amount: 2n ** 255n - 1n }))).toBe(false);
    expect(isUnlimited(row({ standard: 'permit2', amount: 2n ** 159n }))).toBe(true);
    expect(isUnlimited(row({ standard: 'permit2', amount: 2n ** 159n - 1n }))).toBe(false);
  });

  it('never calls an operator grant or an unconfirmed amount unlimited', () => {
    expect(isUnlimited(row({ standard: 'erc721_all', amount: null }))).toBe(false);
    expect(isUnlimited(row({ amount: null, confirmed: false }))).toBe(false);
  });
});

describe('ordering and filters', () => {
  const red = row({ key: 'red', risk: { level: 'red', badge: 'reported', reasons: [] } });
  const caution = row({ key: 'caution', risk: { level: 'caution', badge: 'new', reasons: [] } });
  const unlimited = row({ key: 'unlimited', amount: max });
  const oldest = row({ key: 'oldest', approvedAtMs: now - 50 * day });
  const newest = row({ key: 'newest', approvedAtMs: now - day });

  it('puts red first, then caution, then unlimited, then the oldest', () => {
    const sorted = [newest, oldest, unlimited, caution, red].sort(compareRows).map((r) => r.key);
    expect(sorted).toEqual(['red', 'caution', 'unlimited', 'oldest', 'newest']);
  });

  it('filters risky and unlimited rows', () => {
    const all = [red, caution, unlimited, oldest];
    expect(filterRows(all, 'all')).toHaveLength(4);
    expect(filterRows(all, 'risky').map((r) => r.key)).toEqual(['red', 'caution']);
    expect(filterRows(all, 'unlimited').map((r) => r.key)).toEqual(['unlimited']);
  });
});

describe('text', () => {
  it('writes the amount exactly, or Unlimited', () => {
    expect(amountText(row({ amount: 1_234_567_891n }))).toBe('1,234.567891 USDC');
    expect(amountText(row({ amount: max }))).toBe('Unlimited USDC');
  });

  it('says Unverified token for a token outside the listed set, never for an NFT', () => {
    expect(unverifiedTokenFlag(row({ tokenListed: false }))).toBe(true);
    expect(unverifiedTokenFlag(row({ tokenListed: true }))).toBe(false);
    expect(unverifiedTokenFlag(row({ standard: 'erc721', tokenListed: false }))).toBe(false);
  });

  it('writes unconfirmed, nft and operator rows', () => {
    expect(amountText(row({ amount: null, confirmed: false }))).toBe('USDC');
    expect(amountText(row({ standard: 'erc721', tokenId: 7n, amount: null, symbol: 'APE' }))).toBe(
      'APE #7',
    );
    expect(amountText(row({ standard: 'erc1155_all', amount: null, symbol: 'ITEM' }))).toBe(
      'All ITEM',
    );
  });

  it('uses the short address for a spender with no name', () => {
    expect(titleOf(row({}))).toBe('0x3bFA…e48E');
  });

  it('has help text for every badge', () => {
    expect(badgeCopy('verified').help).toContain("doesn't mean it's safe");
    expect(badgeCopy('not_a_contract').label).toBe('Not a contract');
    expect(badgeCopy('not_checked').variant).toBe('neutral');
    expect(badgeCopy('hacked').variant).toBe('danger');
  });
});

describe('ageText', () => {
  it('reads days, then months, then years', () => {
    expect(ageText(now - 1000, now)).toBe('today');
    expect(ageText(now - day, now)).toBe('1 day');
    expect(ageText(now - 41 * day, now)).toBe('41 days');
    expect(ageText(now - 120 * day, now)).toBe('4 months');
    expect(ageText(now - 800 * day, now)).toBe('2 years');
    expect(ageText(null, now)).toBe('');
  });
});
