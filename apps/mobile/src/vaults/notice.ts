import { copy } from '../copy/copy';
import { formatTokenDetail } from '../money/amount';
import type { VaultNotice } from './controller';

export interface NoticeContext {
  network: string;
  symbol: string;
  decimals: number;
}

/** Failures stay on screen until dismissed; a finished action is a passing toast. */
export function vaultNoticeIsPersistent(notice: VaultNotice): boolean {
  return notice.kind !== 'sent' && notice.kind !== 'cancelled';
}

export function noticeText(notice: VaultNotice, context: NoticeContext): string {
  const text = copy.vault.notice;
  switch (notice.kind) {
    case 'cancelled':
    case 'locked':
    case 'offline':
    case 'failed':
    case 'full':
    case 'reverted':
      return text[notice.kind];
    case 'blocked':
      return text.blocked;
    case 'would-fail':
      return notice.reason === null ? text.wouldFail : text.wouldFailWhy(notice.reason);
    case 'short-of-funds':
      return text.shortOfFunds(
        `${formatTokenDetail(notice.shortfall, context.decimals)} ${context.symbol}`,
        context.network,
      );
    case 'sent':
      return notice.what === 'clear-expired'
        ? text.clearExpired
        : notice.what === 'top-up'
          ? text.topUp
          : text[notice.what];
  }
}
