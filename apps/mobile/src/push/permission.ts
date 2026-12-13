import type { NotificationPermission, NotificationsPort } from './port';

export type PermissionAction = 'none' | 'ask' | 'open-settings';

/** What the "Alerts are off" banner offers for a permission state. */
export function actionFor(permission: NotificationPermission): PermissionAction {
  switch (permission) {
    case 'granted':
    case 'unsupported':
      return 'none';
    case 'ask':
      return 'ask';
    case 'settings':
      return 'open-settings';
  }
}

/** The banner shows whenever the app cannot notify, so the user knows it only checks while open. */
export function alertsOff(permission: NotificationPermission): boolean {
  return permission !== 'granted';
}

/**
 * "Turn on": asks while the system still will, and sends the user to settings afterwards.
 * Returns the permission after the attempt.
 */
export async function turnOn(port: NotificationsPort): Promise<NotificationPermission> {
  const current = await port.permission();
  const action = actionFor(current);
  if (action === 'ask') return port.request();
  if (action === 'open-settings') port.openSettings();
  return current;
}
