import type { ApprovalRow } from './rows';
import { runRevokeAll } from './revokeAll';

const row = (key: string): ApprovalRow => ({
  key,
  chainId: 11155111,
  token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  spender: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
  standard: 'erc20',
  tokenId: null,
  amount: 1n,
  confirmed: true,
  revocable: true,
  tokenListed: true,
  approvedAtMs: null,
  risk: { level: 'safe', badge: 'verified', reasons: [] },
  symbol: 'USDC',
  decimals: 6,
});

const rows = [row('a'), row('b'), row('c')];

function hooks(overrides: Partial<Parameters<typeof runRevokeAll>[1]> = {}) {
  const started: [number, number][] = [];
  const asked: string[] = [];
  return {
    started,
    asked,
    hooks: {
      revoke: (target: ApprovalRow) => {
        asked.push(target.key);
        return Promise.resolve(true);
      },
      stopped: () => false,
      started: (place: number, total: number) => {
        started.push([place, total]);
      },
      ...overrides,
    },
  };
}

describe('runRevokeAll', () => {
  it('revokes in order, one at a time, and reports each place in the run', async () => {
    const run = hooks();
    await expect(runRevokeAll(rows, run.hooks)).resolves.toEqual({
      revoked: 3,
      outcome: 'finished',
    });
    expect(run.asked).toEqual(['a', 'b', 'c']);
    expect(run.started).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('stops at the first refusal or failure and leaves the rest alone', async () => {
    const run = hooks({
      revoke: (target) => {
        run.asked.push(target.key);
        return Promise.resolve(target.key !== 'b');
      },
    });
    await expect(runRevokeAll(rows, run.hooks)).resolves.toEqual({ revoked: 1, outcome: 'failed' });
    expect(run.asked).toEqual(['a', 'b']);
  });

  it('stops before the next approval when asked, keeping the finished ones', async () => {
    let stop = false;
    const run = hooks({
      revoke: (target) => {
        run.asked.push(target.key);
        stop = true;
        return Promise.resolve(true);
      },
      stopped: () => stop,
    });
    await expect(runRevokeAll(rows, run.hooks)).resolves.toEqual({
      revoked: 1,
      outcome: 'stopped',
    });
    expect(run.asked).toEqual(['a']);
  });

  it('does nothing for an empty list', async () => {
    await expect(runRevokeAll([], hooks().hooks)).resolves.toEqual({
      revoked: 0,
      outcome: 'finished',
    });
  });
});
