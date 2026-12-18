import { useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';

import { bannersFor } from '../alerts/banners';
import { useAlerts } from '../alerts/useAlerts';
import { flaggedRows, flaggedSignature } from '../approvals/banner';
import { useApprovals, useScanSigningWallets } from '../approvals/useApprovals';
import { protectionBanner } from '../protection/banner';
import { useProtectionStatus } from '../protection/source';
import { useNotificationPermission } from '../push/usePermission';
import { isBackedUp, setRestoreNote } from '../store/persona';
import { useStore } from '../store/store';
import { useActiveChain, useEnabledChains, useSettings, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import type { WalletsState } from '../wallet/useWallets';
import { walletNoticeSpecs } from '../wallet/walletNotices';
import { composeHomeBanners, type HomeBannerSpec } from './banners';

/** Discovery is not worth a notice until it has been pending for this long. */
export const discoveryNoticeAfterMs = 10_000;

export interface HomeBanners {
  banners: readonly HomeBannerSpec[];
  /** Closes a dismissible banner and remembers it for this persona. */
  dismiss: (kind: 'approvals' | 'delay-note' | 'restore-note') => void;
  permission: ReturnType<typeof useNotificationPermission>;
}

/** The one list of notices Home may show, from the protection status and the other sources. */
export function useHomeBanners(
  account: WalletAccount,
  unreachable: readonly string[],
  offline: boolean,
  offlineSince: string | null,
  walletsState: WalletsState,
  vaultNotices?: readonly HomeBannerSpec[],
): HomeBanners {
  const wallet = useWallet();
  const settings = useSettings();
  const chains = useEnabledChains();
  const active = useActiveChain();
  const status = useProtectionStatus();
  const permission = useNotificationPermission();
  const { state: alertState } = useAlerts();
  const { state: approvalState } = useApprovals(account);
  useScanSigningWallets();
  const backedUp = useStore(wallet.persona, (data) => isBackedUp(data.backup));
  const dismissedSet = useStore(wallet.persona, (data) => data.approvalBannerDismissed);
  const delayDismissed = useStore(wallet.persona, (data) => data.delayNoteDismissed);

  const restoreNote = useStore(wallet.persona, (data) => data.restoreNote);
  const pending = walletsState.status === 'ready' && walletsState.discoveryPending;
  const [discoveryWaited, setDiscoveryWaited] = useState(false);
  useEffect(() => {
    if (!pending) {
      setDiscoveryWaited(false);
      return;
    }
    const timer = setTimeout(() => {
      setDiscoveryWaited(true);
    }, discoveryNoticeAfterMs);
    return () => {
      clearTimeout(timer);
    };
  }, [pending]);
  const walletNotices = useMemo(
    () =>
      walletsState.status === 'ready'
        ? walletNoticeSpecs({
            unlisted: walletsState.unlisted,
            limit: walletsState.limit,
            discoveryPending: walletsState.discoveryPending,
            discoveryWaited,
            offline,
            restoreNote,
          })
        : [],
    [walletsState, discoveryWaited, offline, restoreNote],
  );

  const flagged = useMemo(() => {
    const rows = approvalState.chains.flatMap((chain) => chain.rows);
    return { count: flaggedRows(rows).length, signature: flaggedSignature(rows) };
  }, [approvalState.chains]);

  const banners = useMemo(() => {
    const network = (chainId: number | null) =>
      chains.find((chain) => chain.id === chainId)?.name ?? chains[0]?.name ?? '';
    return composeHomeBanners({
      alerts: bannersFor({
        state: alertState,
        permission: permission.permission,
      }),
      protection: protectionBanner(status, { networkName: network }),
      approvals: flagged.count > 0 && flagged.signature !== dismissedSet ? flagged : null,
      backedUp,
      mainnetNetwork: settings.mode === 'mainnet' ? active.name : null,
      delayNote: Platform.OS === 'ios' && !delayDismissed,
      unreachable,
      offline,
      offlineSince,
      walletNotices,
      ...(vaultNotices === undefined ? {} : { vaultNotices }),
    });
  }, [
    alertState,
    permission.permission,
    status,
    flagged,
    dismissedSet,
    backedUp,
    settings.mode,
    chains,
    active.name,
    delayDismissed,
    unreachable,
    offline,
    offlineSince,
    walletNotices,
    vaultNotices,
  ]);

  const dismiss: HomeBanners['dismiss'] = (kind) => {
    wallet.persona.set((data) =>
      kind === 'approvals'
        ? { ...data, approvalBannerDismissed: flagged.signature }
        : kind === 'restore-note'
          ? setRestoreNote(data, 'seen')
          : { ...data, delayNoteDismissed: true },
    );
  };

  return { banners, dismiss, permission };
}
