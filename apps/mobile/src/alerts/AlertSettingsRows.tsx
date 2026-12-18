import { Icon } from '../components/Icon';
import { Row } from '../components/Row';
import { alertsCopy } from '../copy/alerts';
import { useNotificationPermission } from '../push/usePermission';
import { theme } from '../theme';
import { useAlerts } from './useAlerts';

/**
 * The Settings rows for alerts. Both switches show the one system permission: an alert kind
 * cannot be silenced inside the app, so turning one off sends the person to system settings.
 * The rows Their text depends on the device, never on the persona. */
export function AlertSettingsRows() {
  const { permission, turnOn, openSettings } = useNotificationPermission();
  const { state } = useAlerts();
  const glyph = (name: 'bell' | 'fire' | 'timer') => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );
  const { watcher } = state;
  const flip = (next: boolean) => {
    if (next && permission === 'ask') void turnOn();
    else openSettings();
  };
  const watcherValue =
    watcher.lagMs === null || watcher.status === 'unknown'
      ? alertsCopy.watcher.never
      : watcher.status === 'late'
        ? alertsCopy.watcher.behind(
            `${String(Math.max(1, Math.round(watcher.lagMs / 60_000)))} min`,
          )
        : alertsCopy.watcher.current;

  return (
    <>
      {permission === 'unsupported' ? null : (
        <>
          <Row
            variant="setting"
            surface="card"
            control="switch"
            leading={glyph('fire')}
            title={alertsCopy.permission.hackRow}
            subtitle={
              permission === 'settings'
                ? alertsCopy.permission.blocked
                : alertsCopy.permission.hackSubtitle
            }
            checked={permission === 'granted'}
            onCheckedChange={flip}
            testID="settings-hack-alerts"
          />
          <Row
            variant="setting"
            surface="card"
            control="switch"
            leading={glyph('bell')}
            title={alertsCopy.permission.activityRow}
            checked={permission === 'granted'}
            onCheckedChange={flip}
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
