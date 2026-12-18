import type { AlertBanner } from '../alerts/banners';
import type { BannerVariant } from '../components/Banner';
import type { IconName } from '../components/Icon';
import { homeCopy } from '../copy/home';
import type { ProtectionBanner } from '../protection/banner';

export type HomeBannerAction =
  | 'back-up'
  | 'choose-remove'
  | 'details'
  | 'open-vault'
  | 'open-alerts'
  | 'retry'
  | 'review-approvals'
  | 'settings'
  | 'turn-on';

export interface HomeBannerSpec {
  id: string;
  variant: BannerVariant;
  title: string;
  message: string;
  /** Replaces the variant's own glyph, for a notice the variant does not name, such as being offline. */
  icon?: IconName;
  action?: { label: string; kind: HomeBannerAction };
  /** Present only for banners the person may close; the stack never offers it on the rest. */
  dismiss?: 'approvals' | 'delay-note' | 'restore-note';
}

/**
 * The kit puts what is wrong with the service or the connection between the balance and the tiles,
 * and every other notice below the tiles.
 */
export function sitsAboveTiles(banner: { id: string; variant: BannerVariant }): boolean {
  return (
    banner.variant === 'limited-protection' ||
    banner.variant === 'delay-note' ||
    banner.id === 'offline'
  );
}

export interface ComposeInput {
  alerts: readonly AlertBanner[];
  protection: ProtectionBanner | null;
  /** Flagged approvals not yet dismissed; the signature says which set a dismissal was for. */
  approvals: { count: number; signature: string } | null;
  backedUp: boolean;
  /** The network's plain name on mainnet, null on a test network. */
  mainnetNetwork: string | null;
  /** True on iPhone while the note has not been dismissed. */
  delayNote: boolean;
  unreachable: readonly string[];
  offline: boolean;
  /** When the balances on screen were read, as words ("4 min ago"); null before any read. */
  offlineSince: string | null;
  /** Notices about the wallet list: unlisted keys, a discovery that waits, the restore note. */
  walletNotices?: readonly HomeBannerSpec[];
  /** Notices of the vault on screen. They come first, and a vault has no approvals or phrase to back up. */
  vaultNotices?: readonly HomeBannerSpec[];
}

/**
 * Every notice Home could raise, from one place. The stack decides which one shows; this decides
 * which ones exist, so two sources never say the same thing twice.
 */
export function composeHomeBanners(input: ComposeInput): HomeBannerSpec[] {
  const specs: HomeBannerSpec[] = [];
  const { protection } = input;
  const forVault = input.vaultNotices !== undefined;
  specs.push(...(input.vaultNotices ?? []));

  for (const banner of input.alerts) {
    // The protection banner already covers a limited feed and denied notifications.
    if (banner.id === 'limited' && protection !== null) continue;
    if (banner.id === 'permission' && protection?.variant === 'permission') continue;
    specs.push({
      id: banner.id,
      variant: banner.variant,
      title: banner.title,
      message: banner.message,
      ...(banner.action === undefined || banner.actionLabel === undefined
        ? {}
        : { action: { label: banner.actionLabel, kind: banner.action } }),
    });
  }

  if (protection !== null) {
    specs.push({
      id: protection.id,
      variant: protection.variant,
      title: protection.title,
      message: protection.message,
      action: { label: protection.actionLabel, kind: protection.action },
    });
  }

  if (input.approvals !== null && !forVault) {
    const words = homeCopy.banners.approvals(input.approvals.count);
    specs.push({
      id: 'approvals',
      variant: 'warning',
      title: words.title,
      message: words.message,
      action: { label: words.action, kind: 'review-approvals' },
      dismiss: 'approvals',
    });
  }

  if (!forVault) specs.push(...(input.walletNotices ?? []));

  if (!input.backedUp && !forVault) {
    specs.push({
      id: 'backup',
      variant: 'backup',
      title: homeCopy.banners.backup.title,
      message: homeCopy.banners.backup.message,
      action: { label: homeCopy.banners.backup.action, kind: 'back-up' },
    });
  }

  if (input.mainnetNetwork !== null) {
    const words = homeCopy.banners.mainnet(input.mainnetNetwork);
    specs.push({ id: 'mainnet', variant: 'info', ...words });
  }

  if (input.delayNote) {
    specs.push({
      id: 'delay-note',
      variant: 'delay-note',
      icon: 'bell',
      title: homeCopy.banners.delayNote.title,
      message: homeCopy.banners.delayNote.message,
      dismiss: 'delay-note',
    });
  }

  const namesIt = protection?.id.startsWith('protection-chain_unreachable') ?? false;
  if (!namesIt) {
    for (const network of input.unreachable) {
      const words = homeCopy.banners.unreachable(network);
      specs.push({
        id: `unreachable-${network}`,
        variant: 'warning',
        title: words.title,
        message: words.message,
        action: { label: words.action, kind: 'retry' },
      });
    }
  }

  if (!input.offline) return specs;
  // Offline the pill says so and a banner about reaching a service would only repeat it. What the
  // pill cannot say is how old the numbers are, so this notice does.
  const words = homeCopy.banners.offline(input.offlineSince);
  return [
    ...specs.filter(
      (spec) => spec.variant !== 'limited-protection' && !spec.id.startsWith('unreachable-'),
    ),
    { id: 'offline', variant: 'info', icon: 'wifiOff', ...words },
  ];
}
