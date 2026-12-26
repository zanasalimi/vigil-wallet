import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import Animated from 'react-native-reanimated';

import { Button, ButtonRow } from '../../components/Button';
import { haptic } from '../../components/haptics';
import { Icon } from '../../components/Icon';
import { MorphText } from '../../components/MorphText';
import { Sheet } from '../../components/Sheet';
import { Spinner } from '../../components/Spinner';
import { useReducedMotion } from '../../components/useReducedMotion';
import { useSlowOp } from '../../components/useSlowOp';
import { popIn } from '../../motion/rise';
import { theme } from '../../theme';
import { knownChainName } from '../chains';
import { appsCopy } from '../copy';
import type { WaitingRead } from '../requests';
import { DappLogo } from './DappLogo';

export interface RequestWaitingSheetProps {
  read: WaitingRead;
  onCancel: (topic: string, id: number) => void;
  /** Runs the chain read again. It never repeats a signing request. */
  onRetry: (topic: string, id: number) => void;
  /** The read finished before the words appeared: the review is opening, so say so briefly. */
  ready?: boolean;
}

/**
 * What a request shows while Vigil still reads the chain for it: a spinner at once, words at 2
 * seconds, and at 10 seconds who is slow with Keep waiting, Try again and Cancel, as the kit's
 * waiting sheet does. Nothing here signs anything.
 */
export function RequestWaitingSheet({
  read,
  onCancel,
  onRetry,
  ready = false,
}: RequestWaitingSheetProps) {
  const reduced = useReducedMotion();
  const [attempt, setAttempt] = useState(0);
  const [kept, setKept] = useState(false);
  const phase = useSlowOp({ running: true, attempt });
  const network = read.chainId === undefined ? null : knownChainName(read.chainId);
  const stuck = phase === 'stuck';
  const explained = phase === 'explain' || kept;
  useEffect(() => {
    if (ready) haptic('success');
  }, [ready]);
  const title = ready
    ? appsCopy.readyToReview
    : stuck
      ? appsCopy.waitingSlow(network)
      : kept
        ? appsCopy.stillWaiting
        : explained
          ? appsCopy.checking(read.domain)
          : appsCopy.opening(read.domain);
  const body = ready
    ? appsCopy.readyBody
    : stuck
      ? appsCopy.waitingStuck
      : explained
        ? appsCopy.waiting(network)
        : '\u00a0';

  const cancel = () => {
    onCancel(read.topic, read.id);
  };
  return (
    <Sheet visible bare title={title} onDismiss={cancel} testID="request-waiting-sheet">
      <View style={styles.content}>
        <DappLogo host={read.domain} size="hero" />
        <MorphText variant="sheet-title" style={styles.centred} testID="request-waiting-title">
          {title}
        </MorphText>
        <MorphText variant="message" color="secondary" style={styles.centred}>
          {body}
        </MorphText>
        <View style={styles.indicator}>
          {ready ? (
            <Animated.View {...(reduced ? {} : { entering: popIn })} testID="request-ready-check">
              <Icon name="check" size={theme.size['icon-lg']} color={theme.color.status.safe} />
            </Animated.View>
          ) : stuck ? (
            <Icon name="alert" size={theme.size['icon-lg']} color={theme.color.status.warning} />
          ) : (
            <Spinner />
          )}
        </View>
        {ready ? null : stuck ? (
          <View style={styles.actions}>
            <ButtonRow>
              <Button
                label={appsCopy.keepWaiting}
                variant="secondary"
                size="lg"
                onPress={() => {
                  setKept(true);
                  setAttempt((value) => value + 1);
                }}
                testID="request-waiting-keep"
              />
              <Button
                label={appsCopy.tryAgain}
                variant="primary"
                size="lg"
                onPress={() => {
                  setKept(false);
                  setAttempt((value) => value + 1);
                  onRetry(read.topic, read.id);
                }}
                testID="request-waiting-retry"
              />
            </ButtonRow>
            <Button
              label={appsCopy.decline}
              variant="ghost"
              size="lg"
              onPress={cancel}
              testID="request-waiting-cancel"
            />
          </View>
        ) : (
          <View style={styles.actions}>
            <Button
              label={appsCopy.decline}
              variant="secondary"
              size="lg"
              onPress={cancel}
              testID="request-waiting-cancel"
            />
          </View>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { alignItems: 'center', gap: theme.space['2'] },
  centred: { textAlign: 'center' },
  indicator: { marginTop: theme.space['2'], minHeight: theme.size['icon-lg'] },
  actions: { alignSelf: 'stretch', gap: theme.space['1'], marginTop: theme.space['3'] },
});
