import { Button } from '../components/Button';
import { AppText } from '../components/AppText';
import { Sheet } from '../components/Sheet';
import { copy } from '../copy/copy';

export const backupWarningStates = ['default', 'disabled'] as const;
export type BackupWarningState = (typeof backupWarningStates)[number];

export interface BackupWarningSheetProps {
  visible: boolean;
  onBackUp: () => void;
  onLater: () => void;
  /** Both actions rest while the choice is being saved, so a double tap cannot act twice. */
  state?: BackupWarningState;
}

/**
 * Shown once before the first receive without a backup. It holds no backup state of its own:
 * the screen decides when to show it, and only after the wallet is unlocked.
 */
export function BackupWarningSheet({
  visible,
  onBackUp,
  onLater,
  state = 'default',
}: BackupWarningSheetProps) {
  return (
    <Sheet
      visible={visible}
      title={copy.receive.backupTitle}
      onDismiss={onLater}
      actions={
        <>
          <Button
            label={copy.receive.backupAction}
            state={state}
            onPress={onBackUp}
            testID="backup-warning-now"
          />
          <Button
            variant="ghost"
            label={copy.receive.backupLater}
            state={state}
            onPress={onLater}
            testID="backup-warning-later"
          />
        </>
      }
    >
      <AppText>{copy.receive.backupBody}</AppText>
    </Sheet>
  );
}
