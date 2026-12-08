/**
 * What the app needs from the platform's notification service. The adapter that wraps the
 * Expo notifications package implements this; everything else in the app depends on the shape.
 */
export type NotificationPermission =
  /** Notifications are allowed. */
  | 'granted'
  /** Not decided yet, or denied but the system will still show its prompt once more. */
  | 'ask'
  /** Denied and the system will not prompt again; only the system settings can change it. */
  | 'settings'
  /** This build or device has no notification support, so the app only polls. */
  | 'unsupported';

export type PushPlatform = 'android' | 'ios';

export interface NotificationsPort {
  platform: PushPlatform;
  permission(): Promise<NotificationPermission>;
  /** Shows the system prompt and returns the permission afterwards. */
  request(): Promise<NotificationPermission>;
  /** The Expo push token, or null when the service cannot issue one. */
  token(): Promise<string | null>;
  openSettings(): void;
  /**
   * Posts the local notification with the fixed text. It takes no arguments on purpose:
   * nothing about an alert may reach the lock screen.
   */
  showAlertNotification(): Promise<void>;
}

/**
 * What the app hears from the notification service. No listener receives the notification,
 * because a push is only a trigger and its content never steers anything.
 */
export interface WakeEvents {
  /** A push arrived while the app is running. Returns the unsubscribe function. */
  onWake(listener: () => void): () => void;
  /** The user tapped a notification while the app was running. Returns the unsubscribe function. */
  onTap(listener: () => void): () => void;
  /** Whether the user's tap on a notification started this launch; reading it clears it. */
  launchedByTap(): Promise<boolean>;
}
