import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { haptic } from '../components/haptics';
import { Sheet } from '../components/Sheet';
import { prePromptCopy } from '../copy/approvals';
import { theme } from '../theme';
import { useNotificationPermission } from './usePermission';

export type PrePromptOutcome = 'granted' | 'denied' | 'later';

export interface NotificationPrePromptProps {
  visible: boolean;
  onDone: (outcome: PrePromptOutcome) => void;
}

/**
 * The reason, in plain words, before the system's own prompt. The prompt opens only from
 * "Allow alerts", so a person who is not ready never spends their one chance to say yes.
 */
export function NotificationPrePrompt({ visible, onDone }: NotificationPrePromptProps) {
  const { turnOn } = useNotificationPermission();
  const [asking, setAsking] = useState(false);

  const allow = () => {
    setAsking(true);
    void turnOn()
      .then((next) => {
        const granted = next === 'granted';
        // Feedback only on the result, never while the system prompt is open.
        haptic(granted ? 'success' : 'warning');
        onDone(granted ? 'granted' : 'denied');
      })
      .finally(() => {
        setAsking(false);
      });
  };

  return (
    <Sheet
      visible={visible}
      title={prePromptCopy.title}
      onDismiss={() => {
        if (!asking) onDone('later');
      }}
      testID="notification-pre-prompt"
      actions={
        <>
          <Button
            label={prePromptCopy.allow}
            width="full"
            state={asking ? 'loading' : 'default'}
            onPress={allow}
            testID="pre-prompt-allow"
          />
          <Button
            label={prePromptCopy.notNow}
            variant="ghost"
            width="full"
            state={asking ? 'disabled' : 'default'}
            onPress={() => {
              onDone('later');
            }}
            testID="pre-prompt-not-now"
          />
        </>
      }
    >
      <AppText variant="body" color="secondary" style={styles.body}>
        {prePromptCopy.body}
      </AppText>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: theme.space['2'] },
});
