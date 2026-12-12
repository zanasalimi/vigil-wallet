import type { ApprovalRow } from '../approvals/rows';
import type { ExposureRead } from './exposure';
import { rowsForAlert, orderByExposure, headline } from './revokePlan';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const other = '0x2222222222222222222222222222222222222222' as const;
const usdc = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
const dai = '0x6B175474E89094C44Da98b954EedeAC495271d0F' as const;

function row(token: `0x${string}`, overrides: Partial<ApprovalRow> = {}): ApprovalRow {
  return {
    key: `1|erc20|${token.toLowerCase()}|${spender.toLowerCase()}|`,
    chainId: 1,
    token,
    spender,
    standard: 'erc20',
    tokenId: null,
    amount: null,
    confirmed: true,
    revocable: true,
    tokenListed: true,
    approvedAtMs: null,
    risk: { level: 'red', badge: 'hacked', reasons: [] },
    symbol: 'USDC',
    decimals: 6,
    ...overrides,
  };
}

const read = (amounts: Record<string, bigint | null>): ExposureRead => ({
  items: Object.entries(amounts).map(([token, exposed]) => ({
    record: {
      token: token as `0x${string}`,
      spender,
      standard: 'erc20',
      amount: null,
      tokenId: null,
      blockNumber: 1n,
      approvedAtMs: null,
    },
    confirmation: { kind: 'active', amount: exposed },
    exposed,
  })),
  live: true,
  unknown: false,
});

describe('rowsForAlert', () => {
  it('keeps the rows to the flagged spender on the alert chain, compared case-insensitively', () => {
    const rows = [
      row(usdc),
      row(dai, { spender: other }),
      row(dai, { chainId: 10 }),
      row(dai, { spender: spender.toLowerCase() as `0x${string}` }),
    ];
    expect(rowsForAlert(rows, { chainId: 1, address: spender })).toEqual([rows[0], rows[3]]);
  });
});

describe('orderByExposure', () => {
  it('puts the largest exposure first and the unknown ones last', () => {
    const rows = [row(usdc), row(dai)];
    const ordered = orderByExposure(rows, read({ [usdc]: 5n, [dai]: 90n }));
    expect(ordered.map((item) => item.token)).toEqual([dai, usdc]);
    const unknown = orderByExposure(rows, read({ [usdc]: null, [dai]: 1n }));
    expect(unknown.map((item) => item.token)).toEqual([dai, usdc]);
  });

  it('keeps the given order with no read', () => {
    const rows = [row(usdc), row(dai)];
    expect(orderByExposure(rows, null)).toEqual(rows);
  });
});

describe('headline', () => {
  it('names the biggest exposure for the sentence', () => {
    const rows = [row(usdc), row(dai, { symbol: 'DAI', decimals: 18 })];
    expect(headline(rows, read({ [usdc]: 2_950_000_000n, [dai]: 1n }))).toEqual({
      amount: '2,950',
      symbol: 'USDC',
    });
  });

  it('says nothing when the chain has not been read', () => {
    expect(headline([row(usdc)], null)).toBeNull();
    expect(headline([row(usdc)], read({ [usdc]: null }))).toBeNull();
  });
});
