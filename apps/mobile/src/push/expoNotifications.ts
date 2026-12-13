import { alertNotification } from './content';
import type { NotificationPermission, NotificationsPort, PushPlatform, WakeEvents } from './port';

interface PermissionState {
  granted: boolean;
  canAskAgain: boolean;
}

/**
 * The part of expo-notifications the adapter uses, declared structurally so tests can stand in
 * for the native side. The importance and visibility enums are type parameters because the
 * library owns their definitions.
 */
export interface NotificationsModule<Importance = number, Visibility = number> {
  AndroidImportance: { HIGH: Importance };
  AndroidNotificationVisibility: { PUBLIC: Visibility };
  getPermissionsAsync(): Promise<PermissionState>;
  requestPermissionsAsync(): Promise<PermissionState>;
  getExpoPushTokenAsync(options: { projectId: string }): Promise<{ data: string }>;
  setNotificationChannelAsync(
    channelId: string,
    channel: { name: string; importance: Importance; lockscreenVisibility: Visibility },
  ): Promise<unknown>;
  scheduleNotificationAsync(request: {
    content: { title: string; body: string };
    trigger: { channelId: string };
  }): Promise<unknown>;
}

export interface ExpoNotificationsOptions<Importance, Visibility> {
  module: NotificationsModule<Importance, Visibility>;
  platform: PushPlatform;
  /** The EAS project the push token belongs to; without it no token can be issued. */
  projectId: string | null;
  openSettings: () => void;
}

function permissionOf(state: { granted: boolean; canAskAgain: boolean }): NotificationPermission {
  if (state.granted) return 'granted';
  return state.canAskAgain ? 'ask' : 'settings';
}

/**
 * Wraps expo-notifications behind the port. Nothing here asks for permission on its own: the
 * system prompt appears only from `request`, which the user's opt-in triggers, and a token is
 * only fetched once permission is already granted.
 */
export function createExpoNotifications<Importance, Visibility>(
  options: ExpoNotificationsOptions<Importance, Visibility>,
): NotificationsPort {
  const { module, platform } = options;

  async function ensureChannel(): Promise<void> {
    if (platform !== 'android') return;
    await module.setNotificationChannelAsync(alertNotification.channelId, {
      name: alertNotification.channelName,
      importance: module.AndroidImportance.HIGH,
      // The text is fixed and content-free, so it is safe on the lock screen.
      lockscreenVisibility: module.AndroidNotificationVisibility.PUBLIC,
    });
  }

  return {
    platform,
    async permission() {
      return permissionOf(await module.getPermissionsAsync());
    },
    async request() {
      // Android 13 only lists the app in system settings once a channel exists.
      await ensureChannel();
      return permissionOf(await module.requestPermissionsAsync());
    },
    async token() {
      if (options.projectId === null) return null;
      if (permissionOf(await module.getPermissionsAsync()) !== 'granted') return null;
      const token = await module.getExpoPushTokenAsync({ projectId: options.projectId });
      return token.data;
    },
    openSettings: options.openSettings,
    async showAlertNotification() {
      await ensureChannel();
      await module.scheduleNotificationAsync({
        content: { title: alertNotification.title, body: alertNotification.body },
        trigger: { channelId: alertNotification.channelId },
      });
    },
  };
}

/** The listener half of expo-notifications, kept apart so each adapter stays small to fake. */
export interface WakeModule {
  addNotificationReceivedListener(listener: () => void): { remove(): void };
  addNotificationResponseReceivedListener(listener: () => void): { remove(): void };
  getLastNotificationResponseAsync(): Promise<unknown>;
  clearLastNotificationResponseAsync(): Promise<void>;
}

/** Reports that something arrived or was tapped. The notification itself is never passed on. */
export function createExpoWakeEvents(module: WakeModule): WakeEvents {
  return {
    onWake(listener) {
      const subscription = module.addNotificationReceivedListener(() => {
        listener();
      });
      return () => {
        subscription.remove();
      };
    },
    onTap(listener) {
      const subscription = module.addNotificationResponseReceivedListener(() => {
        listener();
      });
      return () => {
        subscription.remove();
      };
    },
    async launchedByTap() {
      const response = await module.getLastNotificationResponseAsync();
      if (response === null || response === undefined) return false;
      // Cleared so a later cold start is not mistaken for the same tap.
      await module.clearLastNotificationResponseAsync();
      return true;
    },
  };
}
