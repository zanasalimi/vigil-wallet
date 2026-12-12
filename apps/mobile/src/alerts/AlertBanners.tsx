import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Sheet } from '../components/Sheet';
import { alertsCopy } from '../copy/alerts';
import { useNotificationPermission } from '../push/usePermission';
import { theme } from '../theme';
import { bannersFor, type AlertBannerAction } from './banners';
import { openAlerts } from './state';
import { useAlerts } from './useAlerts';

export interface AlertBannersProps {
  surface: 'home' | 'alerts';
  onOpenAlerts: () => void;
  onReviewApprovals: () => void;
}

/** Danger, stale-watcher, missed-alert and notification banners, shared by Home and Alerts. */
export function AlertBanners({ surface, onOpenAlerts, onReviewApprovals }: AlertBannersProps) {
  const { data, state } = useAlerts();
  const { permission, turnOn, openSettings } = useNotificationPermission();
  const [asking, setAsking] = useState(false);
  const topRed = openAlerts(data).find((alert) => alert.level === 'red') ?? null;
  const banners = bannersFor({ state, permission, topRed, surface });

  const run = (action: AlertBannerAction | undefined) => {
    if (action === 'open-alerts') onOpenAlerts();
    if (action === 'review-approvals') onReviewApprovals();
    if (action === 'turn-on') setAsking(true);
  };

  return (
    <>
      <View style={styles.list}>
        {banners.map((banner) => (
          <Banner
            key={banner.id}
            // Danger and limited-protection cannot be dismissed, by type.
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
      <Sheet
        visible={asking}
        title={
          permission === 'settings' ? alertsCopy.permission.title : alertsCopy.permission.sheetTitle
        }
        onDismiss={() => {
          setAsking(false);
        }}
        actions={
          <>
            {permission === 'settings' ? (
              <Button
                label={alertsCopy.permission.openSettings}
                onPress={() => {
                  openSettings();
                  setAsking(false);
                }}
              />
            ) : (
              <Button
                label={alertsCopy.permission.turnOn}
                onPress={() => {
                  void turnOn().then((next) => {
                    // A refusal keeps the sheet open so it can say what to do next.
                    if (next !== 'settings') setAsking(false);
                  });
                }}
              />
            )}
            <Button
              label={alertsCopy.permission.notNow}
              variant="ghost"
              onPress={() => {
                setAsking(false);
              }}
            />
          </>
        }
      >
        <AppText variant="body" color="secondary">
          {permission === 'settings'
            ? alertsCopy.permission.blocked
            : alertsCopy.permission.sheetBody}
        </AppText>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  list: { gap: theme.space['2'] },
});
