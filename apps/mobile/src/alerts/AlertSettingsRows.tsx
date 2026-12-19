import { useEffect, useState } from 'react';

import { Icon } from '../components/Icon';
import { Row } from '../components/Row';
import { alertsCopy } from '../copy/alerts';
import { formatSpan } from '../time/time';
import { useNotificationPermission } from '../push/usePermission';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import { hydrateInstallFlags, type NotifyClass } from './cache';
import { setNotifyPreference } from './notifyPreferences';
import { theme } from '../theme';
import { useAlerts } from './useAlerts';

/**
 * The Settings rows for alerts. Each switch is its own on-device choice, kept with the install
 * so a background wake can read it. Turning one on for the first time asks the system for
 * notification permission. Alerts are evaluated whether or not a switch is on; a switch only
 * decides whether the phone shows a notification. The rows read the same on every persona.
 */
export function AlertSettingsRows() {
  const { permission, checked, turnOn, openSettings } = useNotificationPermission();
  const { state } = useAlerts();
  const glyph = (name: 'bell' | 'fire' | 'timer') => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );
  const { watcher } = state;
  const wallet = useWallet();
  const choices = useStore(wallet.alerts.install, (value) => value.notify);
  // Both answers are needed before a switch can tell the truth. Until then it is disabled, not off.
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    void hydrateInstallFlags(wallet.alerts.install, wallet.alerts.storage).then(() => {
      if (active) setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [wallet]);
  const known = checked && loaded;
  const choose = (kind: NotifyClass) => (next: boolean) => {
    void setNotifyPreference(wallet.alerts.install, wallet.alerts.storage, kind, next);
    if (!next) return;
    if (permission === 'ask') void turnOn();
    else if (permission === 'settings') openSettings();
  };
  const watcherValue =
    watcher.lagMs === null || watcher.status === 'unknown'
      ? alertsCopy.watcher.never
      : watcher.status === 'late'
        ? alertsCopy.watcher.behind(formatSpan(watcher.lagMs))
        : alertsCopy.watcher.current;

  return (
    <>
      {permission === 'unsupported' ? null : (
        <>
          <Row
            variant="setting"
            surface="card"
            control="switch"
            state={known ? 'default' : 'disabled'}
            leading={glyph('fire')}
            title={alertsCopy.permission.hackRow}
            subtitle={
              permission === 'settings'
                ? alertsCopy.permission.blocked
                : alertsCopy.permission.hackSubtitle
            }
            checked={permission === 'granted' && choices.hack}
            onCheckedChange={choose('hack')}
            testID="settings-hack-alerts"
          />
          <Row
            variant="setting"
            surface="card"
            control="switch"
            state={known ? 'default' : 'disabled'}
            leading={glyph('bell')}
            title={alertsCopy.permission.activityRow}
            checked={permission === 'granted' && choices.activity}
            onCheckedChange={choose('activity')}
            testID="settings-activity-alerts"
          />
        </>
      )}
      <Row
        variant="setting"
        surface="card"
        leading={glyph('timer')}
        title={alertsCopy.watcher.lastSeen}
        value={watcherValue}
        testID="settings-watcher"
      />
    </>
  );
}
