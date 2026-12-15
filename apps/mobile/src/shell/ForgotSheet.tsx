import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Checkbox } from '../components/Checkbox';
import { haptic } from '../components/haptics';
import { HoldButton } from '../components/HoldButton';
import { ProgressLine } from '../components/ProgressLine';
import { Sheet } from '../components/Sheet';
import { useSlowOp } from '../components/useSlowOp';
import { componentCopy } from '../copy/components';
import { lockCopy } from '../copy/lock';
import { theme } from '../theme';
import type { Shell } from './controller';

export interface ForgotSheetProps {
  visible: boolean;
  shell: Shell;
  onDismiss: () => void;
}

/**
 * The way out for a forgotten password. It reads nothing before the unlock, so it is the same for
 * every phone and both wallets, and it always warns that a restore needs a recovery phrase or file.
 */
export function ForgotSheet({ visible, shell, onDismiss }: ForgotSheetProps) {
  const [understood, setUnderstood] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowOp({ running: erasing, attempt });

  useEffect(() => {
    if (visible) haptic('warning');
    else {
      setUnderstood(false);
      setFailed(false);
    }
  }, [visible]);

  async function erase() {
    setFailed(false);
    setErasing(true);
    try {
      await shell.erase('device', 'restore');
    } catch {
      setFailed(true);
    } finally {
      setErasing(false);
    }
  }

  const copy = lockCopy.forgotSheet;
  return (
    <Sheet
      visible={visible}
      title={copy.title}
      onDismiss={onDismiss}
      mustDecide={erasing}
      testID="forgot-sheet"
      actions={
        <>
          <HoldButton
            variant="destructive"
            label={copy.hold}
            verb={copy.holdVerb}
            state={erasing ? 'loading' : understood ? 'default' : 'disabled'}
            testID="erase-hold"
            onConfirm={() => {
              void erase();
            }}
          />
          <Button label={copy.back} variant="ghost" testID="forgot-back" onPress={onDismiss} />
        </>
      }
    >
      <View style={styles.body}>
        <AppText color="secondary">{copy.body}</AppText>
        <Banner variant="danger" title={copy.bannerTitle} message={copy.bannerBody} />
        <Checkbox
          label={copy.checkbox}
          checked={understood}
          onChange={setUnderstood}
          testID="forgot-understood"
        />
        {erasing ? (
          <ProgressLine
            phase={slow}
            words={copy.erasing}
            stuckWords={copy.erasingStuck}
            actions={[
              {
                label: componentCopy.slowOp.keepWaiting,
                onPress: () => {
                  setAttempt((count) => count + 1);
                },
              },
            ]}
            testID="forgot-slow"
          />
        ) : null}
        {failed ? (
          <View style={styles.failed}>
            <AppText color="secondary" testID="forgot-error">
              {copy.failed}
            </AppText>
            <Button
              label={lockCopy.tryAgain}
              variant="secondary"
              size="sm"
              width="auto"
              testID="forgot-retry"
              onPress={() => {
                void erase();
              }}
            />
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['4'] },
  failed: { gap: theme.space['2'] },
});
