import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { Spinner } from '../components/Spinner';
import { StatusCard } from '../components/StatusCard';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { guardianWordsCopy } from '../copy/settings';
import { Screen } from '../screens/Screen';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { shortDate } from '../wallet/backupSummary';

export type GuardianWordsScreenMode = 'show' | 'check';

export interface GuardianWordsScreenProps {
  mode: GuardianWordsScreenMode;
  /** The words were backed up and checked. */
  onDone: (result: 'checked') => void;
  /** The person closed the native window or this screen. */
  onBack: () => void;
}

type Status = 'idle' | 'checked' | 'viewed' | 'failed';

/**
 * Frames the native guardian words window. The words and the check live in that window; this
 * screen opens it, says what is happening while it opens, and records only a passed check.
 */
export function GuardianWordsScreen({ mode, onDone, onBack }: GuardianWordsScreenProps) {
  const { native, vault, persona, nowMs } = useWallet();
  useSecureScreen(vault);
  const words = native.guardianWords;
  const { running, run } = useAsyncAction();
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running, attempt });
  const [status, setStatus] = useState<Status>('idle');
  const started = useRef(false);
  const copy = guardianWordsCopy;

  const open = useCallback(() => {
    if (words === null) return;
    setStatus('idle');
    void run(async () => {
      const result = mode === 'show' ? await words.reveal() : await words.check();
      if (result === 'checked') {
        persona.set((data) => ({ ...data, guardianWords: { state: 'checked', atMs: nowMs() } }));
        setStatus('checked');
      } else if (result === 'done') setStatus('viewed');
      else if (result === 'failed') setStatus('failed');
      else onBack();
    });
  }, [words, mode, run, persona, nowMs, onBack]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    open();
  }, [open]);

  const title = mode === 'show' ? copy.show.title : copy.check.title;
  const body = mode === 'show' ? copy.show.body : copy.check.body;
  const explain = running && phase === 'explain';
  const stuck = running && (phase === 'stuck' || phase === 'timeout');
  const working = running && phase !== 'quick';

  return (
    <Screen
      title={title}
      onBack={onBack}
      footer={
        status === 'checked' ? (
          <Button
            label={copy.show.continue}
            onPress={() => {
              onDone('checked');
            }}
            testID="guardian-words-continue"
          />
        ) : undefined
      }
    >
      {words === null ? (
        <EmptyState title={copy.show.unavailable} body={copy.show.unavailableBody} mood="sleep" />
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.chip} accessible accessibilityLabel={copy.chip}>
            <Icon name="shield" size={theme.size['icon-md']} color={theme.color.text.primary} />
            <AppText variant="subhead" weight="600">
              {copy.chip}
            </AppText>
          </View>
          <AppText color="secondary">{body}</AppText>
          <AppText variant="footnote" color="secondary">
            {copy.notWallet}
          </AppText>
          <AppText variant="footnote" color="secondary">
            {copy.vigilNever}
          </AppText>

          {status === 'checked' ? (
            <StatusCard
              icon="check"
              tone="ok"
              title={copy.show.done}
              subtitle={shortDate(nowMs())}
            />
          ) : null}
          {working ? (
            <View style={styles.wait}>
              <Spinner />
              <View style={styles.waitText}>
                {explain || stuck ? (
                  <AppText variant="footnote" color="secondary" accessibilityLiveRegion="polite">
                    {copy.show.working}
                  </AppText>
                ) : null}
                <Announce message={explain ? copy.show.working : null} />
                {stuck ? (
                  <Button
                    label={copy.show.keepWaiting}
                    variant="secondary"
                    size="sm"
                    width="auto"
                    onPress={() => {
                      setAttempt((value) => value + 1);
                    }}
                  />
                ) : null}
              </View>
            </View>
          ) : null}
          {status === 'failed' || status === 'viewed' ? (
            <View style={styles.wait}>
              {status === 'failed' ? (
                <AppText variant="subhead" style={styles.error} accessibilityRole="alert">
                  {copy.show.failed}
                </AppText>
              ) : null}
              <Button label={copy.show.tryAgain} onPress={open} testID="guardian-words-retry" />
            </View>
          ) : null}
        </ScrollView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['3'],
  },
  chip: { flexDirection: 'row', alignItems: 'center', gap: theme.space['2'] },
  wait: { gap: theme.space['3'], alignItems: 'flex-start' },
  waitText: { gap: theme.space['2'] },
  error: { color: theme.color.status.danger },
});
