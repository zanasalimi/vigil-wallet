import { useState } from 'react';

import { BannerStack, type StackedBanner } from '../components/BannerStack';
import { useNotificationPermission } from '../push/usePermission';
import { NotificationPermissionSheet } from './NotificationPermissionSheet';
import { bannersFor, type AlertBannerAction } from './banners';
import { useAlerts } from './useAlerts';

export interface AlertBannersProps {
  onReviewApprovals: () => void;
}

/** Stale-watcher, missed-alert and notification banners, shared by Home and Alerts. */
export function AlertBanners({ onReviewApprovals }: AlertBannersProps) {
  const { state } = useAlerts();
  const { permission, checked, turnOn, openSettings } = useNotificationPermission();
  const [asking, setAsking] = useState(false);
  const banners = bannersFor({ state, permission: checked ? permission : null });

  const run = (action: AlertBannerAction | undefined) => {
    if (action === 'review-approvals') onReviewApprovals();
    if (action === 'turn-on') setAsking(true);
  };

  return (
    <>
      <BannerStack
        // Home already buzzed for the same notices; this screen only lays them out.
        buzz={false}
        banners={banners.map((banner): StackedBanner => ({
          id: banner.id,
          variant: banner.variant,
          title: banner.title,
          message: banner.message,
          ...(banner.action === undefined || banner.actionLabel === undefined
            ? {}
            : {
                actionLabel: banner.actionLabel,
                onAction: () => {
                  run(banner.action);
                },
                link: true,
              }),
        }))}
      />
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
}
