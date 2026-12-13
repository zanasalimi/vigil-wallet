import { copy } from '../copy/copy';
import { guardianNoticeText } from './notice';

const context = { symbol: 'ETH', decimals: 18 };
const to = '0x4444444444444444444444444444444444444444';

describe('guardianNoticeText', () => {
  it('names the amount and recipient of a stopped withdrawal', () => {
    expect(
      guardianNoticeText(
        { kind: 'stopped', earlier: 0, to, value: 1_500_000_000_000_000_000n },
        context,
      ),
    ).toBe(copy.guardianMode.stopped('1.5 ETH', '0x4444…4444'));
  });

  it('adds how many earlier withdrawals the stop also covered', () => {
    const text = guardianNoticeText({ kind: 'stopped', earlier: 2, to, value: 1n }, context);
    expect(text).toContain(copy.guardianMode.stoppedEarlier(2));
  });

  it('counts a stop of everything', () => {
    expect(guardianNoticeText({ kind: 'stopped-all', count: 3 }, context)).toBe(
      copy.guardianMode.stoppedAll(3),
    );
  });

  it.each(['cancelled', 'locked', 'failed', 'reverted'] as const)('words %s', (kind) => {
    expect(guardianNoticeText({ kind }, context)).toBe(copy.guardianMode[kind]);
  });

  it('words the refusals and the offline and gas cases', () => {
    expect(guardianNoticeText({ kind: 'blocked', reasons: ['x'] }, context)).toBe(
      copy.guardianMode.blocked,
    );
    expect(guardianNoticeText({ kind: 'offline' }, context)).toBe(copy.guardianMode.offlineBody);
    expect(guardianNoticeText({ kind: 'no-gas' }, context)).toBe(copy.guardianMode.noGasBody);
    expect(guardianNoticeText({ kind: 'executed-first' }, context)).toBe(
      copy.guardianMode.executedFirst,
    );
  });
});
