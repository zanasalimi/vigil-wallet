import { StyleSheet, View } from 'react-native';

import { componentCopy } from '../copy/components';
import { theme } from '../theme';
import { announce, liveRegion } from './a11y';
import { AppText } from './AppText';
import { Button } from './Button';
import { DotMatrix } from './DotMatrix';
import { Spinner } from './Spinner';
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
  /**
   * `center` (the default) puts the words and actions on the middle axis, no spinner. Loading, slow and
   * error words are centred wherever they appear.
   * `start` is for a line directly under a field: a dots spinner, then the words, with the actions under them.
   * `stacked` is the in-list line on a centred axis: the spinner on top, the words and actions under it.
   */
  align?: 'start' | 'center' | 'stacked';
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
  align = 'center',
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
  const centered = align !== 'start';
  const marked = align !== 'center';
  const stuck = phase === 'stuck';
  const text = (
    <View style={centered ? styles.centerText : styles.startText}>
      {stuck && stuckTitle !== undefined ? (
        <AppText variant="callout" weight="600" style={centered ? styles.centerWords : undefined}>
          {stuckTitle}
        </AppText>
      ) : null}
      <AppText
        variant="callout"
        color="secondary"
        testID={`${testID}-words`}
        style={centered ? styles.centerWords : undefined}
      >
        {line}
      </AppText>
      {stuck && actions.length > 0 ? (
        <View
          testID={`${testID}-actions`}
          style={[styles.actions, centered ? styles.actionsCenter : null]}
        >
          {actions.map((action) => (
            <Button
              key={action.label}
              label={action.label}
              variant="secondary"
              size="sm"
              width="auto"
              onPress={action.onPress}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
  return (
    <View
      testID={testID}
      style={centered ? styles.centerBlock : styles.startBlock}
      {...liveRegion('polite')}
    >
      {marked ? (
        <View testID={`${testID}-mark`} style={styles.mark}>
          {stuck ? (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <DotMatrix
                pattern="bang"
                size={theme.size['icon-md']}
                color={theme.color.status.warning}
                floor={0.12}
              />
            </View>
          ) : (
            <Spinner />
          )}
        </View>
      ) : null}
      {text}
    </View>
  );
}

const styles = StyleSheet.create({
  startBlock: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.space['2.5'],
    paddingTop: theme.space['3.5'],
  },
  centerBlock: { alignItems: 'center', gap: theme.space['2'], paddingTop: theme.space['2'] },
  mark: { width: theme.size['icon-md'], height: theme.size['icon-md'] },
  startText: { flex: 1, minWidth: 0, alignItems: 'flex-start', gap: theme.space['2.5'] },
  centerText: { alignSelf: 'stretch', alignItems: 'center', gap: theme.space['2'] },
  centerWords: { textAlign: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
  actionsCenter: { justifyContent: 'center' },
});
