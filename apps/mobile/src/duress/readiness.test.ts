import type { HistoryEntry } from '../history/build';
import { readiness } from './readiness';

const day = 86_400_000;
const now = 100 * day;

function entry(
  direction: 'sent' | 'received',
  atMs: number,
  status: HistoryEntry['status'] = 'confirmed',
) {
  return { direction, atMs, status } as HistoryEntry;
}

describe('readiness', () => {
  it('fails all three for a wallet that was never used', () => {
    expect(readiness([], now)).toEqual({ funded: false, active: false, aged: false });
  });

  it('counts funding from a confirmed incoming transfer only', () => {
    expect(readiness([entry('received', now - 1, 'pending')], now).funded).toBe(false);
    expect(readiness([entry('received', now - 1)], now).funded).toBe(true);
  });

  it('counts activity from a confirmed outgoing transfer', () => {
    expect(readiness([entry('sent', now - 1)], now).active).toBe(true);
    expect(readiness([entry('sent', now - 1, 'failed')], now).active).toBe(false);
  });

  it('needs the first funding to be at least seven days old', () => {
    expect(readiness([entry('received', now - 7 * day + 1)], now).aged).toBe(false);
    expect(readiness([entry('received', now - 7 * day)], now).aged).toBe(true);
    expect(
      readiness([entry('received', now - 1), entry('received', now - 30 * day)], now).aged,
    ).toBe(true);
  });
});
