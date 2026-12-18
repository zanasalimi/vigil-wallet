import { StyleSheet, View } from 'react-native';

import { componentCopy } from '../copy/components';
import { theme } from '../theme';
import { announce, liveRegion } from './a11y';
import { AppText } from './AppText';
import { Button } from './Button';
import type { SlowOpPhase } from './slowOp';
import { useEffect, useRef } from 'react';

export interface ProgressAction {
  label: string;
  onPress: () => void;
}

export interface ProgressLineProps {
  phase: SlowOpPhase;
  /** Present-tense words for the 2 second step, such as "Checking this transaction...". */
  words?: string;
  /** What we know once it has been 10 seconds. */
  stuckWords?: string;
  /** A heading over the stuck words, for a wait that names who is slow. */
  stuckTitle?: string;
  /** Only the choices that are true for this operation; one that left the phone has no Cancel. */
  actions?: readonly ProgressAction[];
  testID?: string;
}

/**
 * One line under the element the user is looking at. It says nothing until the wait is long
 * enough to need words, and then gives next steps in the same place.
 */
export function ProgressLine({
  phase,
  words = componentCopy.slowOp.working,
  stuckWords = componentCopy.slowOp.stuck,
  stuckTitle,
  actions = [],
  testID = 'progress-line',
}: ProgressLineProps) {
  const spoken = useRef<string | null>(null);
  const line = phase === 'explain' ? words : phase === 'stuck' ? stuckWords : null;

  useEffect(() => {
    // Once per phase, so a re-render never repeats the line to a screen reader.
    if (line === null || spoken.current === line) return;
    spoken.current = line;
    announce(line);
  }, [line]);

  useEffect(() => {
    if (phase === 'idle' || phase === 'quick' || phase === 'working') spoken.current = null;
  }, [phase]);

  if (line === null) return null;
  return (
    <View testID={testID} style={styles.block} {...liveRegion('polite')}>
      {phase === 'stuck' && stuckTitle !== undefined ? (
        <AppText variant="callout" weight="600">
          {stuckTitle}
        </AppText>
      ) : null}
      <AppText variant="callout" color="secondary">
        {line}
      </AppText>
      {phase === 'stuck' && actions.length > 0 ? (
        <View style={styles.actions}>
          {actions.map((action) => (
            <Button
              key={action.label}
              label={action.label}
              variant="ghost"
              size="sm"
              width="auto"
              onPress={action.onPress}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: theme.space['2'], paddingTop: theme.space['2'] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
});
