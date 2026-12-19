import type { PriceSnapshot } from '../prices/prices';
import type { ApprovalEvent, SentRecord } from '../store/persona';
import type { HistoryEntry } from './build';
import {
  counterpartyLabel,
  entryFeeFiat,
  entryFiat,
  entrySubtitle,
  entryTitle,
  flattenActivity,
  pendingSeconds,
} from './rows';

const now = new Date(2026, 11, 15, 12, 0, 0).getTime();
const peer = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';

function entry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: 'a:local',
    chainId: 11155111,
    hash: `0x${'a'.repeat(64)}`,
    direction: 'sent',
    status: 'confirmed',
    token: null,
    symbol: 'ETH',
    decimals: 18,
    amount: 10n ** 17n,
    counterparty: peer,
    counterpartyName: null,
    atMs: new Date(2026, 11, 15, 9, 12, 0).getTime(),
    blockNumber: null,
    feePaid: null,
    local: null,
    hidden: null,
    ...overrides,
  };
}

describe('flattenActivity', () => {
  it('puts a heading before the entries of each day', () => {
    const today = entry({ id: 'today' });
    const earlier = entry({ id: 'earlier', atMs: now - 3 * 24 * 3_600_000 });
    const items = flattenActivity([today, earlier], now);
    expect(items.map((item) => item.kind)).toEqual(['header', 'entry', 'header', 'entry']);
    expect(items[0]).toMatchObject({ label: 'Today' });
  });

  it('marks only pending entries the chain still lets the user replace', () => {
    const pending = entry({ id: 'p', status: 'pending', hash: `0x${'b'.repeat(64)}` });
    const done = entry({ id: 'd' });
    const items = flattenActivity([pending, done], now, (hash) => hash === pending.hash);
    expect(items.flatMap((item) => (item.kind === 'entry' ? [item.replaceable] : []))).toEqual([
      true,
      false,
    ]);
  });
});

describe('row text', () => {
  it('names the other side in the title', () => {
    expect(entryTitle(entry())).toBe('Sent to 0x71C7…\u2060976F');
    expect(entryTitle(entry({ direction: 'received' }))).toBe('Received from 0x71C7…\u2060976F');
  });

  it('prefers a saved name to the address', () => {
    expect(counterpartyLabel(entry({ counterpartyName: 'Sara' }))).toBe('Sara');
    expect(entryTitle(entry({ counterpartyName: 'Sara' }))).toBe('Sent to Sara');
  });

  it('names a revoke by the spender it ended', () => {
    const revoke = entry({
      local: { kind: 'revoke' } as SentRecord,
      counterpartyName: 'FastBridge',
    });
    expect(entryTitle(revoke)).toBe('Revoked FastBridge');
  });

  it('names an approval an app asked for, and says a blocked one cost nothing', () => {
    const event = {
      id: 'e',
      outcome: 'granted',
      chainId: 1,
      limited: true,
      status: 'confirmed',
    } as ApprovalEvent;
    expect(entryTitle(entry({ event, counterpartyName: 'Aave' }))).toBe('Approved Aave');
    const blocked = entry({
      event: { ...event, outcome: 'blocked', status: 'not-sent' },
      status: 'not-sent',
    });
    expect(entryTitle(blocked)).toBe('Approval blocked');
    expect(entrySubtitle(blocked, 0, now)).toBe('Today, 09:12');
  });

  it('puts the day and the clock on a settled row, as the design does', () => {
    expect(entrySubtitle(entry(), 0, now)).toBe('Today, 09:12');
    const old = entry({ atMs: now - 24 * 3_600_000 });
    expect(entrySubtitle(old, 0, now)).toMatch(/^Yesterday, \d\d:\d\d$/);
  });

  it('explains a failed transfer in plain words', () => {
    expect(entrySubtitle(entry({ status: 'failed' }), 0, now)).toBe(
      'Failed. Nothing was sent. You paid a network fee.',
    );
    expect(entrySubtitle(entry({ status: 'not-sent' }), 0, now)).toBe(
      'Not sent. The network dropped it.',
    );
  });

  it('counts how long a transfer has been pending', () => {
    const pending = entry({ status: 'pending', atMs: now - 42_000 });
    expect(pendingSeconds(pending, now)).toBe(42);
    expect(entrySubtitle(pending, 42, now)).toBe('Pending 42 s');
    expect(pendingSeconds(entry(), now)).toBe(0);
  });
});

describe('entryFiat', () => {
  const prices: PriceSnapshot = {
    asOfMs: now,
    entries: [{ chainId: 11155111, token: null, usdE18: 3_686n * 10n ** 18n, usd24hAgoE18: null }],
  };

  it('values a priced transfer in dollars', () => {
    expect(entryFiat(entry({ amount: 5n * 10n ** 16n }), prices, 'mainnet', now)).toBe('$184.30');
  });

  it('shows nothing on testnets, without a price, or for an approval', () => {
    expect(entryFiat(entry(), prices, 'testnet', now)).toBeNull();
    expect(entryFiat(entry(), null, 'mainnet', now)).toBeNull();
    expect(entryFiat(entry({ chainId: 1 }), prices, 'mainnet', now)).toBeNull();
    const revoke = entry({ local: { kind: 'revoke' } as SentRecord });
    expect(entryFiat(revoke, prices, 'mainnet', now)).toBeNull();
  });

  it('shows nothing once the prices are too old to trust', () => {
    const stale = { ...prices, asOfMs: now - 25 * 3_600_000 };
    expect(entryFiat(entry(), stale, 'mainnet', now)).toBeNull();
  });
});

describe('entryFeeFiat', () => {
  const prices: PriceSnapshot = {
    asOfMs: now,
    entries: [{ chainId: 11155111, token: null, usdE18: 3_000n * 10n ** 18n, usd24hAgoE18: null }],
  };
  // 1e9 gwei-wei x 1000 = 1e12 wei = 0.000001 ETH = $0.003 at $3,000.
  const paid = entry({ feePaid: 10n ** 12n });

  it('prices the fee in dollars, in thousandths when it is under a cent', () => {
    expect(entryFeeFiat(paid, prices, 'mainnet', now)).toBe('$0.003');
  });

  it('shows nothing on testnets, without a price, without a fee or on old prices', () => {
    expect(entryFeeFiat(paid, prices, 'testnet', now)).toBeNull();
    expect(entryFeeFiat(paid, null, 'mainnet', now)).toBeNull();
    expect(entryFeeFiat(entry({ feePaid: null }), prices, 'mainnet', now)).toBeNull();
    expect(entryFeeFiat(entry({ chainId: 1, feePaid: 5n }), prices, 'mainnet', now)).toBeNull();
    const stale = { ...prices, asOfMs: now - 25 * 3_600_000 };
    expect(entryFeeFiat(paid, stale, 'mainnet', now)).toBeNull();
  });
});
