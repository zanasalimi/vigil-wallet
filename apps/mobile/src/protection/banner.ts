import { protectionCopy } from '../copy/protection';
import type { BannerVariant } from '../components/Banner';
import { groupNetworks, groupReasons } from './networkName';
import type { ProtectionReason, ProtectionStatus } from './status';

export type ProtectionAction = 'retry' | 'settings' | 'details' | 'turn-on';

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
  'Turn on': 'turn-on',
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
  for (const group of groupReasons(status.reasons)) {
    const words = protectionCopy.reason(
      group.reason,
      groupNetworks(group, context.networkName),
      context.lagMinutes ?? null,
      group.chainIds.length > 1,
    );
    if (words === null) continue;
    return {
      id: `protection-${group.reason}-${String(group.chainIds[0] ?? 'all')}`,
      variant: variantOf[group.reason] ?? 'limited-protection',
      title: words.title,
      message: words.line,
      actionLabel: words.action,
      action: actionOf[words.action] ?? 'retry',
    };
  }
  return null;
}
