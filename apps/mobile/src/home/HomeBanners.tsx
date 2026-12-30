import { memo, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { BannerStack, orderBanners, type StackedBanner } from '../components/BannerStack';
import { NotificationPermissionSheet } from '../alerts/NotificationPermissionSheet';
import { homeBannerGap, homeBannerAboveGap, homeSectionGap } from '../components/metrics';
import { homeCopy } from '../copy/home';
import { sitsAboveTiles, type HomeBannerAction, type HomeBannerSpec } from './banners';
import { useHomeBanners, type HomeBanners as HomeBannerState } from './useHomeBanners';
import type { WalletsState } from '../wallet/useWallets';

export interface HomeBannersProps {
  unreachable: readonly string[];
  offline: boolean;
  offlineSince: string | null;
  /** The signer's wallet list as Home read it, for the notices about it. */
  walletsState: WalletsState;
  /** True while a retry is running, so the action says so instead of looking idle. */
  retrying: boolean;
  onBackUp: () => void;
  onApprovals: () => void;
  onAlerts: () => void;
  onProtection: () => void;
  onRetry: () => void;
  /** Opens the picker for a wallet to remove, from the unlisted-keys notice. */
  onChooseRemove?: () => void;
  /** Set while a vault is on Home: its notices lead the stack, and the wallet-only ones are left out. */
  vaultNotices?: readonly HomeBannerSpec[];
  onOpenVault?: () => void;
  /**
   * The tiles. They sit between the two places a banner can go, and learn whether one is above
   * them so the gap is not counted twice.
   */
  children: (bannerAbove: boolean) => ReactNode;
}

// Actions that go somewhere else make the whole banner the button, with a chevron, as in the kit.
// The ones that act in place keep their own button, and so does a banner that can also be closed,
// because a link banner has no room for the close button.
const opens: ReadonlySet<HomeBannerAction> = new Set([
  'open-vault',
  'choose-remove',
  'back-up',
  'open-alerts',
  'settings',
]);

function stacked(
  spec: HomeBannerSpec,
  retrying: boolean,
  run: (kind: HomeBannerAction) => void,
  dismiss: HomeBannerState['dismiss'],
): StackedBanner {
  const checking = spec.action?.kind === 'retry' && retrying;
  // The protection pill beside the balance already opens the details, so a banner that only says
  // "Details" is plain text, as in the kit.
  const action = spec.action?.kind === 'details' ? undefined : spec.action;
  const base = {
    id: spec.id,
    title: spec.title,
    message: spec.message,
    ...(spec.icon === undefined ? {} : { icon: spec.icon }),
    ...(action === undefined || spec.dismiss !== undefined || !opens.has(action.kind)
      ? {}
      : { link: true }),
    ...(action === undefined
      ? {}
      : {
          actionLabel: checking ? homeCopy.banners.checking : action.label,
          onAction: () => {
            if (!checking) run(action.kind);
          },
        }),
  };
  const close = spec.dismiss;
  switch (spec.variant) {
    case 'info':
    case 'warning':
    case 'delay-note':
    case 'permission':
      return {
        ...base,
        variant: spec.variant,
        ...(close === undefined
          ? {}
          : {
              onDismiss: () => {
                dismiss(close);
              },
            }),
      };
    case 'backup':
    case 'danger':
    case 'device':
    case 'limited-protection':
      return { ...base, variant: spec.variant };
  }
}

/** Home's notices on both sides of the tiles, plus the sheet that turns notifications on. */
export const HomeBanners = memo(function HomeBanners({
  unreachable,
  offline,
  offlineSince,
  walletsState,
  retrying,
  onBackUp,
  onApprovals,
  onAlerts,
  onProtection,
  onRetry,
  onChooseRemove,
  vaultNotices,
  onOpenVault,
  children,
}: HomeBannersProps) {
  const [asking, setAsking] = useState(false);
  const state = useHomeBanners(unreachable, offline, offlineSince, walletsState, vaultNotices);
  const { permission, turnOn, openSettings } = state.permission;
  const { banners, dismiss } = state;

  const items = useMemo(() => {
    const run = (kind: HomeBannerAction) => {
      if (kind === 'back-up') onBackUp();
      else if (kind === 'review-approvals') onApprovals();
      else if (kind === 'open-alerts') onAlerts();
      else if (kind === 'retry') onRetry();
      else if (kind === 'choose-remove') onChooseRemove?.();
      else if (kind === 'open-vault') onOpenVault?.();
      else if (kind === 'turn-on') setAsking(true);
      else onProtection();
    };
    return banners.map((spec) => stacked(spec, retrying, run, dismiss));
  }, [
    banners,
    retrying,
    dismiss,
    onBackUp,
    onApprovals,
    onAlerts,
    onProtection,
    onRetry,
    onChooseRemove,
    onOpenVault,
  ]);

  const ordered = orderBanners(items);
  const first = ordered[0];
  // The status sources answer after the tiles are on screen. A notice that arrives then goes below them, because
  // one above would push the tiles down while a finger is already aiming at them. Only a notice present on the
  // first render of this stack sits above, where the kit draws it.
  const mountedWithAbove = useRef(first !== undefined && sitsAboveTiles(first));
  const above = mountedWithAbove.current && first !== undefined && sitsAboveTiles(first);
  // Only that one goes above: with every notice there, an iPhone showed the tiles only after a scroll.
  const top = above ? ordered.slice(0, 1) : [];
  const rest = above ? ordered.slice(1) : ordered;

  return (
    <>
      {top.length === 0 ? null : (
        <View style={styles.stackAbove}>
          <BannerStack banners={top} testID="banner-stack-above" />
        </View>
      )}
      {children(above)}
      {rest.length === 0 ? null : (
        <View style={styles.stackBelow}>
          <BannerStack banners={rest} buzz={!above} />
        </View>
      )}
      <NotificationPermissionSheet
        visible={asking}
        permission={permission}
        turnOn={turnOn}
        openSettings={openSettings}
        onDismiss={() => {
          setAsking(false);
        }}
      />
    </>
  );
});

const styles = StyleSheet.create({
  stackAbove: { marginBottom: homeBannerAboveGap, marginTop: homeSectionGap },
  stackBelow: { marginBottom: homeBannerGap },
});
