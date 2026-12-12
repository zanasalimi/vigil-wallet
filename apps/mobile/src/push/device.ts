import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Linking, Platform } from 'react-native';

import { createExpoNotifications, createExpoWakeEvents } from './expoNotifications';
import type { NotificationsPort, WakeEvents } from './port';
import { easProjectId } from './projectId';

export interface DeviceNotifications {
  notifications: NotificationsPort | null;
  wakes: WakeEvents | null;
}

/**
 * The notification service of this phone, or nothing where there is none (the web build), in
 * which case the app only polls. The app never shows a push while it is open: its own banners
 * cover that, and a foreground push must not put sender-chosen text on screen.
 */
export function createDeviceNotifications(): DeviceNotifications {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return { notifications: null, wakes: null };
  }
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
  });
  return {
    notifications: createExpoNotifications({
      module: Notifications,
      platform: Platform.OS,
      projectId: easProjectId(Constants.expoConfig?.extra),
      openSettings: () => {
        void Linking.openSettings();
      },
    }),
    wakes: createExpoWakeEvents(Notifications),
  };
}
