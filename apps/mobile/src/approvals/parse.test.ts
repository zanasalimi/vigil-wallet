import { parseApprovalsPage } from './parse';

const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';

const item = {
  token,
  spender,
  standard: 'erc20',
  amount: '100000000',
  token_id: null,
  block_number: '7311000',
  approved_at: '2026-10-01T08:00:00Z',
};
const risk = {
  spender,
  level: 'caution',
  kind: 'contract',
  reasons: ['spender_unknown'],
  source: 'none',
  age_days: 3,
};

function body(overrides: Record<string, unknown> = {}): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      approvals: [item],
      risk: [risk],
      to_block: '7311925',
      head_block: '7312000',
      has_more: true,
      ...overrides,
    }),
  );
}

describe('parseApprovalsPage', () => {
  it('reads a page', () => {
    const page = parseApprovalsPage(body());
    expect(page).toEqual({
      approvals: [
        {
          token,
          spender,
          standard: 'erc20',
          amount: 100_000_000n,
          tokenId: null,
          blockNumber: 7_311_000n,
          approvedAtMs: Date.parse('2026-10-01T08:00:00Z'),
          tokenListed: null,
        },
      ],
      risk: [{ spender, level: 'caution', kind: 'contract', reasons: ['spender_unknown'] }],
      toBlock: 7_311_925n,
      headBlock: 7_312_000n,
      hasMore: true,
      riskComplete: true,
    });
  });

  it('reads token_listed as true, false or unknown, and ignores anything else', () => {
    const listed = (value: unknown) =>
      parseApprovalsPage(body({ approvals: [{ ...item, token_listed: value }] }))?.approvals[0]
        ?.tokenListed;
    expect(listed(true)).toBe(true);
    expect(listed(false)).toBe(false);
    expect(listed(null)).toBeNull();
    expect(listed('yes')).toBeNull();
  });

  it('reads risk_complete, and takes an absent field as complete', () => {
    expect(parseApprovalsPage(body({ risk_complete: false }))?.riskComplete).toBe(false);
    expect(parseApprovalsPage(body({ risk_complete: true }))?.riskComplete).toBe(true);
    expect(parseApprovalsPage(body())?.riskComplete).toBe(true);
    // A value that is not a boolean is not trusted to mean complete.
    expect(parseApprovalsPage(body({ risk_complete: 'yes' }))?.riskComplete).toBe(false);
  });

  it('keeps amounts above 2^53 exact', () => {
    const max = (2n ** 256n - 1n).toString();
    const page = parseApprovalsPage(body({ approvals: [{ ...item, amount: max }] }));
    expect(page?.approvals[0]?.amount).toBe(2n ** 256n - 1n);
  });

  it('reads an erc721 token id and an operator grant with no amount', () => {
    const page = parseApprovalsPage(
      body({
        approvals: [
          { ...item, standard: 'erc721', amount: null, token_id: '42' },
          { ...item, standard: 'erc721_all', amount: null },
        ],
      }),
    );
    expect(page?.approvals.map((entry) => [entry.standard, entry.amount, entry.tokenId])).toEqual([
      ['erc721', null, 42n],
      ['erc721_all', null, null],
    ]);
  });

  it('drops a row of a standard it cannot revoke instead of guessing', () => {
    const page = parseApprovalsPage(body({ approvals: [{ ...item, standard: 'erc4626' }, item] }));
    expect(page?.approvals).toHaveLength(1);
  });

  it('drops a row whose address is not an address', () => {
    const page = parseApprovalsPage(body({ approvals: [{ ...item, spender: '0x12' }] }));
    expect(page?.approvals).toEqual([]);
  });

  it('treats an unknown level as red and an unknown kind as a plain address', () => {
    const page = parseApprovalsPage(body({ risk: [{ ...risk, level: 'fine', kind: 'wizard' }] }));
    expect(page?.risk[0]).toMatchObject({ level: 'red', kind: 'eoa' });
  });

  it('refuses a body that is not the contract shape', () => {
    expect(parseApprovalsPage(new TextEncoder().encode('[]'))).toBeNull();
    expect(parseApprovalsPage(new TextEncoder().encode('not json'))).toBeNull();
    expect(parseApprovalsPage(body({ to_block: 'soon' }))).toBeNull();
    expect(parseApprovalsPage(body({ has_more: 'yes' }))).toBeNull();
    expect(parseApprovalsPage(body({ approvals: 'none' }))).toBeNull();
  });

  it('refuses a to_block past the head', () => {
    expect(parseApprovalsPage(body({ to_block: '7312001' }))).toBeNull();
  });

  it('refuses a page over the contract limits', () => {
    expect(parseApprovalsPage(body({ approvals: Array(1001).fill(item) }))).toBeNull();
    expect(parseApprovalsPage(body({ risk: Array(201).fill(risk) }))).toBeNull();
  });
});
