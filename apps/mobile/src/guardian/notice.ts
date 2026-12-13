import { copy } from '../copy/copy';
import { formatTokenDetail } from '../money/amount';
import type { GuardianNotice } from './controller';

export interface GuardianNoticeContext {
  symbol: string;
  decimals: number;
}

const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** Results that need the user to act or understand something stay on screen until dismissed. */
export function guardianNoticeIsPersistent(notice: GuardianNotice): boolean {
  return notice.kind !== 'stopped' && notice.kind !== 'stopped-all' && notice.kind !== 'cancelled';
}

/** Plain-language result of a stop. Every branch says what happened and, where it helps, what to do. */
export function guardianNoticeText(notice: GuardianNotice, context: GuardianNoticeContext): string {
  const text = copy.guardianMode;
  switch (notice.kind) {
    case 'stopped': {
      const base = text.stopped(
        `${formatTokenDetail(notice.value, context.decimals)} ${context.symbol}`,
        short(notice.to),
      );
      return notice.earlier > 0 ? `${base} ${text.stoppedEarlier(notice.earlier)}` : base;
    }
    case 'stopped-all':
      return text.stoppedAll(notice.count);
    case 'cancelled':
    case 'locked':
    case 'failed':
    case 'reverted':
      return text[notice.kind];
    case 'blocked':
      return text.blocked;
    case 'offline':
      return text.offlineBody;
    case 'no-gas':
      return text.noGasBody;
    case 'executed-first':
      return text.executedFirst;
  }
}
