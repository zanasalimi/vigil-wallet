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
  turnOn: () => Promise<NotificationPermission>;
  openSettings: () => void;
} {
  const wallet = useWallet();
  const { notifications } = wallet.alerts;
  const [permission, setPermission] = useState<NotificationPermission>(
    notifications === null ? 'unsupported' : 'ask',
  );

  const read = useCallback(() => {
    if (notifications === null) return;
    void notifications.permission().then(setPermission);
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
    turnOn: async () => {
      if (notifications === null) return 'unsupported';
      const next = await turnOn(notifications);
      setPermission(next);
      // Opting in is the one moment a token is first requested.
      if (next === 'granted') void pushRegistrar(wallet)?.ensure();
      return next;
    },
    openSettings: () => {
      notifications?.openSettings();
    },
  };
}
