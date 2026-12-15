import type { SentRecord } from '../store/persona';
import type { HistoryEntry } from './build';
import {
  counterpartyLabel,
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
  it('says Sent or Received, with the other side on the second line', () => {
    expect(entryTitle(entry())).toBe('Sent');
    expect(entrySubtitle(entry(), 0)).toMatch(/^To 0x71C7…\u2060976F · \d\d:\d\d$/);
    expect(entryTitle(entry({ direction: 'received' }))).toBe('Received');
    expect(entrySubtitle(entry({ direction: 'received' }), 0)).toMatch(/^From 0x71C7/);
  });

  it('prefers a saved name to the address', () => {
    expect(counterpartyLabel(entry({ counterpartyName: 'Sara' }))).toBe('Sara');
  });

  it('names a revoke by what it took away', () => {
    const revoke = entry({ local: { kind: 'revoke' } as SentRecord, symbol: 'USDC' });
    expect(entryTitle(revoke)).toBe('Revoked USDC access');
    expect(entrySubtitle(revoke, 0)).not.toMatch(/^To /);
  });

  it('explains a failed transfer in plain words', () => {
    expect(entrySubtitle(entry({ status: 'failed' }), 0)).toBe(
      'Failed. Nothing was sent. You paid a network fee.',
    );
  });

  it('counts how long a transfer has been pending', () => {
    const pending = entry({ status: 'pending', atMs: now - 42_000 });
    expect(pendingSeconds(pending, now)).toBe(42);
    expect(entrySubtitle(pending, 42)).toBe('Pending · 42 s');
    expect(pendingSeconds(entry(), now)).toBe(0);
  });
});
