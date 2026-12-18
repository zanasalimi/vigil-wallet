import type { HomeBannerSpec } from '../home/banners';
import { walletCopy } from '../copy/wallets';

export interface WalletNoticeInput {
  /** Imported keys the phone holds that the list does not show. */
  unlisted: number;
  limit: number;
  discoveryPending: boolean;
  /** Discovery was pending for 10 seconds without finishing. */
  discoveryWaited: boolean;
  offline: boolean;
  restoreNote: 'pending' | 'seen' | null;
}

/** The Home notices about the wallet list itself. The banner stack decides which one shows. */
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
  if (input.discoveryPending && (input.discoveryWaited || input.offline)) {
    specs.push({
      id: 'wallet-discovery',
      variant: 'info',
      title: words.discovery.title,
      message: words.discovery.body,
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
