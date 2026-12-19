import type { HomeBannerSpec } from '../home/banners';
import { walletCopy } from '../copy/wallets';

export interface WalletNoticeInput {
  /** Imported keys the phone holds that the list does not show. */
  unlisted: number;
  limit: number;
  restoreNote: 'pending' | 'seen' | null;
}

/**
 * The Home notices about the wallet list itself. The banner stack decides which one shows.
 * A search that is still running is not one of them: a banner that arrives late moves the tiles
 * under a finger, so that line lives in the wallet menu instead.
 */
export function walletNoticeSpecs(input: WalletNoticeInput): HomeBannerSpec[] {
  const specs: HomeBannerSpec[] = [];
  const words = walletCopy.notices;
  if (input.unlisted > 0) {
    specs.push({
      id: 'wallet-unlisted',
      variant: 'warning',
      title: words.unlisted.title(input.unlisted),
      message: words.unlisted.body(input.unlisted, input.limit),
      action: { label: words.unlisted.action, kind: 'choose-remove' },
    });
  }
  if (input.restoreNote === 'pending') {
    specs.push({
      id: 'wallet-restore',
      variant: 'info',
      title: words.restore.title,
      message: words.restore.body,
      dismiss: 'restore-note',
    });
  }
  return specs;
}
