import { Icon } from '../components/Icon';
import { Row } from '../components/Row';
import { alertsCopy } from '../copy/alerts';
import { useNotificationPermission } from '../push/usePermission';
import { theme } from '../theme';
import { useAlerts } from './useAlerts';

/** The two Settings rows for alerts. Their text depends on the device, never on the persona. */
export function AlertSettingsRows() {
  const { permission, turnOn, openSettings } = useNotificationPermission();
  const { state } = useAlerts();
  const glyph = (name: 'bell' | 'clock') => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );
  const { watcher } = state;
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
        <Row
          variant="setting"
          surface="card"
          leading={glyph('bell')}
          title={alertsCopy.permission.settingsRow}
          value={permission === 'granted' ? alertsCopy.permission.on : alertsCopy.permission.off}
          {...(permission === 'settings' ? { subtitle: alertsCopy.permission.blocked } : {})}
          {...(permission === 'granted'
            ? {}
            : {
                control: 'chevron' as const,
                onPress: () => {
                  if (permission === 'settings') openSettings();
                  else void turnOn();
                },
              })}
          testID="settings-alert-notifications"
        />
      )}
      <Row
        variant="setting"
        surface="card"
        leading={glyph('clock')}
        title={alertsCopy.watcher.lastSeen}
        value={watcherValue}
        testID="settings-watcher"
      />
    </>
  );
}
