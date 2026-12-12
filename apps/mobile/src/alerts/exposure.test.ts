import type { Confirmation } from '../approvals/confirm';
import type { ApprovalRecord } from '../approvals/types';
import { readExposure, type ExposureDeps } from './exposure';

const spender = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const usdc = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
const dai = '0x6B175474E89094C44Da98b954EedeAC495271d0F' as const;

const record = (
  token: `0x${string}`,
  standard: ApprovalRecord['standard'] = 'erc20',
): ApprovalRecord => ({
  token,
  spender,
  standard,
  amount: null,
  tokenId: null,
  blockNumber: 1n,
  approvedAtMs: null,
});

function deps(
  confirmations: Confirmation[],
  balances: Record<string, bigint | null>,
): ExposureDeps {
  return {
    confirm: () => Promise.resolve(confirmations),
    balanceOf: (token) => Promise.resolve(balances[token] ?? null),
  };
}

describe('readExposure', () => {
  it('takes the smaller of the balance and the allowance', async () => {
    const result = await readExposure(
      deps(
        [
          { kind: 'active', amount: 500n },
          { kind: 'active', amount: 2n ** 255n },
        ],
        {
          [usdc]: 900n,
          [dai]: 40n,
        },
      ),
      [record(usdc), record(dai)],
    );
    expect(result.items.map((item) => item.exposed)).toEqual([500n, 40n]);
    expect(result.live).toBe(true);
    expect(result.unknown).toBe(false);
  });

  it('reads zero everywhere as not live', async () => {
    const result = await readExposure(
      deps([{ kind: 'gone' }, { kind: 'active', amount: 5n }], { [dai]: 0n }),
      [record(usdc), record(dai)],
    );
    expect(result.live).toBe(false);
    expect(result.items.map((item) => item.exposed)).toEqual([0n, 0n]);
  });

  it('keeps a grant it could not read, so Revoke still works', async () => {
    const result = await readExposure(deps([{ kind: 'unconfirmed' }], {}), [record(usdc)]);
    expect(result.unknown).toBe(true);
    expect(result.items[0]?.exposed).toBeNull();
    expect(result.live).toBe(false);
  });

  it('keeps an allowance whose balance could not be read as unknown', async () => {
    const result = await readExposure(deps([{ kind: 'active', amount: 5n }], { [usdc]: null }), [
      record(usdc),
    ]);
    expect(result.items[0]?.exposed).toBeNull();
    expect(result.unknown).toBe(true);
  });

  it('counts an operator grant as live without a figure', async () => {
    const result = await readExposure(deps([{ kind: 'active', amount: null }], {}), [
      record(usdc, 'erc721_all'),
    ]);
    expect(result.live).toBe(true);
    expect(result.items[0]?.exposed).toBeNull();
  });

  it('is empty for no records', async () => {
    expect(await readExposure(deps([], {}), [])).toEqual({
      items: [],
      live: false,
      unknown: false,
    });
  });
});
