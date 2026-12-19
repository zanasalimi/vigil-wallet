import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { pushRegistrar } from '../alerts/useAlerts';
import { useWallet } from '../wallet/context';
import { turnOn } from './permission';
import type { NotificationPermission } from './port';

/**
 * The notification permission as the system reports it now. It is read again whenever the app
 * returns to the foreground, because the user may have changed it in system settings.
 */
export function useNotificationPermission(): {
  permission: NotificationPermission;
  /** False until the system has answered once; before that `permission` is only a placeholder. */
  checked: boolean;
  turnOn: () => Promise<NotificationPermission>;
  openSettings: () => void;
} {
  const wallet = useWallet();
  const { notifications } = wallet.alerts;
  const [permission, setPermission] = useState<NotificationPermission>(
    notifications === null ? 'unsupported' : 'ask',
  );
  const [checked, setChecked] = useState(notifications === null);

  const read = useCallback(() => {
    if (notifications === null) return;
    void notifications.permission().then((value) => {
      setPermission(value);
      setChecked(true);
    });
  }, [notifications]);

  useEffect(() => {
    read();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') read();
    });
    return () => {
      subscription.remove();
    };
  }, [read]);

  return {
    permission,
    checked,
    turnOn: async () => {
      if (notifications === null) return 'unsupported';
      const next = await turnOn(notifications);
      setPermission(next);
      setChecked(true);
      // Opting in is the one moment a token is first requested.
      if (next === 'granted') void pushRegistrar(wallet)?.ensure();
      return next;
    },
    openSettings: () => {
      notifications?.openSettings();
    },
  };
}
