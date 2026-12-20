import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { haptic } from '../components/haptics';
import { Sheet } from '../components/Sheet';
import { lockCopy } from '../copy/lock';
import { theme } from '../theme';
import { EraseRefusedError, type Shell } from './controller';

export interface ForgotSheetProps {
  visible: boolean;
  shell: Shell;
  onDismiss: () => void;
}

/**
 * The way out for a forgotten password. It reads nothing before the unlock, so it is the same for
 * every phone and both wallets and never says whether a backup exists. The main action is to keep
 * trying; erasing asks once more in a dialog, and the phone's own credential is checked inside it.
 */
export function ForgotSheet({ visible, shell, onDismiss }: ForgotSheetProps) {
  const [asking, setAsking] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [failure, setFailure] = useState<'failed' | 'refused' | null>(null);

  useEffect(() => {
    if (!visible) {
      setAsking(false);
      setFailure(null);
    }
  }, [visible]);

  async function erase() {
    setFailure(null);
    setErasing(true);
    try {
      await shell.erase('device', 'restore');
    } catch (error) {
      setFailure(error instanceof EraseRefusedError ? 'refused' : 'failed');
    } finally {
      setErasing(false);
      setAsking(false);
    }
  }

  const copy = lockCopy.forgotSheet;
  return (
    <>
      <Sheet
        visible={visible}
        title={copy.title}
        onDismiss={onDismiss}
        mustDecide={erasing}
        testID="forgot-sheet"
        actions={
          <>
            <Button label={copy.keepTrying} testID="forgot-back" onPress={onDismiss} />
            <Button
              label={copy.erase}
              variant="destructive-soft"
              testID="forgot-erase"
              onPress={() => {
                haptic('warning');
                setAsking(true);
              }}
            />
          </>
        }
      >
        <View style={styles.body}>
          <AppText variant="sub" color="secondary">
            {copy.body}
          </AppText>
          <AppText variant="sub" color="secondary">
            {copy.keepTryingNote}
          </AppText>
          {failure !== null ? (
            <AppText variant="sub" color="secondary" testID="forgot-error">
              {failure === 'refused' ? copy.refused : copy.failed}
            </AppText>
          ) : null}
        </View>
      </Sheet>
      <Dialog
        visible={asking}
        variant="destructive"
        title={copy.dialogTitle}
        body={copy.dialogBody}
        confirm={{
          label: copy.dialogConfirm,
          onPress: () => {
            void erase();
          },
        }}
        cancel={{
          label: copy.dialogCancel,
          onPress: () => {
            if (!erasing) setAsking(false);
          },
        }}
        confirmState={erasing ? 'loading' : 'default'}
      />
    </>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['2.5'] },
});
