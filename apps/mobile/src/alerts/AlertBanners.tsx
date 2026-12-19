import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Banner } from '../components/Banner';
import { useNotificationPermission } from '../push/usePermission';
import { theme } from '../theme';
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
      <View style={styles.list}>
        {banners.map((banner) => (
          <Banner
            key={banner.id}
            // Limited-protection cannot be dismissed, by type.
            variant={banner.variant}
            title={banner.title}
            message={banner.message}
            testID={`alert-banner-${banner.id}`}
            {...(banner.action === undefined || banner.actionLabel === undefined
              ? {}
              : {
                  actionLabel: banner.actionLabel,
                  onAction: () => {
                    run(banner.action);
                  },
                  link: true,
                })}
          />
        ))}
      </View>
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

const styles = StyleSheet.create({
  list: { gap: theme.space['2'] },
});
