import type { HistoryEntry } from '../history/build';
import { suggestLimit, suggestionWindowMs } from './limitSuggestion';

const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E' as const;
const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' as const;
const other = '0x5290840009852788' + '6E0F7030069857D2E4169EE7';
const now = 1_000 * 86_400_000;
const target = { chainId: 1, spender, token };

function entry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: 'x',
    chainId: 1,
    hash: '0x01',
    direction: 'sent',
    status: 'confirmed',
    token,
    symbol: 'USDT',
    decimals: 6,
    amount: 100_000_000n,
    counterparty: spender,
    counterpartyName: null,
    atMs: now - 86_400_000,
    blockNumber: 1n,
    feePaid: null,
    local: null,
    hidden: null,
    ...overrides,
  };
}

describe('suggestLimit', () => {
  it('adds up what was sent to that app in that token', () => {
    expect(suggestLimit([entry(), entry({ id: 'y', amount: 50_000_000n })], target, now)).toBe(
      150_000_000n,
    );
  });

  it('has no number when there is no history to base one on', () => {
    expect(suggestLimit([], target, now)).toBeNull();
  });

  it('ignores other apps, other tokens, other networks, received funds and old sends', () => {
    expect(
      suggestLimit(
        [
          entry({ counterparty: other as `0x${string}` }),
          entry({ token: other as `0x${string}` }),
          entry({ chainId: 8453 }),
          entry({ direction: 'received' }),
          entry({ atMs: now - suggestionWindowMs - 1 }),
          entry({ status: 'pending' }),
        ],
        target,
        now,
      ),
    ).toBeNull();
  });
});
