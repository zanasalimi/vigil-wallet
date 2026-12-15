import { protectionCopy } from '../copy/protection';
import type { BannerVariant } from '../components/Banner';
import type { ProtectionReason, ProtectionStatus } from './status';

export type ProtectionAction = 'retry' | 'settings' | 'details';

export interface ProtectionBanner {
  id: string;
  variant: BannerVariant;
  title: string;
  message: string;
  actionLabel: string;
  action: ProtectionAction;
}

const variantOf: Partial<Record<ProtectionReason, BannerVariant>> = {
  device_modified: 'device',
  alerts_off: 'permission',
};

const actionOf: Readonly<Record<string, ProtectionAction>> = {
  Details: 'details',
  'Open settings': 'settings',
  'Try again': 'retry',
};

export interface ProtectionBannerContext {
  networkName: (chainId: number | null) => string;
  /** Minutes the watcher is behind, when the core says. */
  lagMinutes?: number | null;
}

/**
 * The banner for the most severe reason, or null. Offline and checking never show one: the pill
 * carries those, and a banner would repeat it.
 */
export function protectionBanner(
  status: ProtectionStatus,
  context: ProtectionBannerContext,
): ProtectionBanner | null {
  if (status.level !== 'limited') return null;
  for (const entry of status.reasons) {
    const words = protectionCopy.reason(
      entry.reason,
      context.networkName(entry.chainId),
      context.lagMinutes ?? null,
    );
    if (words === null) continue;
    return {
      id: `protection-${entry.reason}-${String(entry.chainId ?? 'all')}`,
      variant: variantOf[entry.reason] ?? 'limited-protection',
      title: words.title,
      message: words.line,
      actionLabel: words.action,
      action: actionOf[words.action] ?? 'retry',
    };
  }
  return null;
}
