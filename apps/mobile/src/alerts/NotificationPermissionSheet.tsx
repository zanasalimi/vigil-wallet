import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Sheet } from '../components/Sheet';
import { alertsCopy } from '../copy/alerts';
import type { useNotificationPermission } from '../push/usePermission';

type Permission = ReturnType<typeof useNotificationPermission>;

export interface NotificationPermissionSheetProps {
  visible: boolean;
  permission: Permission['permission'];
  turnOn: Permission['turnOn'];
  openSettings: Permission['openSettings'];
  onDismiss: () => void;
}

/** The sheet that explains notifications before the system asks, or sends the person to Settings. */
export function NotificationPermissionSheet({
  visible,
  permission,
  turnOn,
  openSettings,
  onDismiss,
}: NotificationPermissionSheetProps) {
  const blocked = permission === 'settings';
  return (
    <Sheet
      visible={visible}
      title={blocked ? alertsCopy.permission.title : alertsCopy.permission.sheetTitle}
      onDismiss={onDismiss}
      actions={
        <>
          {blocked ? (
            <Button
              label={alertsCopy.permission.openSettings}
              onPress={() => {
                openSettings();
                onDismiss();
              }}
            />
          ) : (
            <Button
              label={alertsCopy.permission.turnOn}
              onPress={() => {
                void turnOn().then((next) => {
                  // A refusal keeps the sheet open so it can say what to do next.
                  if (next !== 'settings') onDismiss();
                });
              }}
            />
          )}
          <Button label={alertsCopy.permission.notNow} variant="ghost" onPress={onDismiss} />
        </>
      }
    >
      <AppText variant="body" color="secondary">
        {blocked ? alertsCopy.permission.blocked : alertsCopy.permission.sheetBody}
      </AppText>
    </Sheet>
  );
}
