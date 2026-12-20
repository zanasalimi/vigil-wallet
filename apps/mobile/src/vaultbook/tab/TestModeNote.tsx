import { useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { AppText } from '../../components/AppText';
import { Badge } from '../../components/Badge';
import { badgeHeight } from '../../components/metrics';
import { vaultTabCopy } from '../../copy/vaults';
import { theme } from '../../theme';

const text = vaultTabCopy;
// One line of the note, as the kit sets it. The pill is a little taller than a line, so it is
// centred on the first line and overhangs it rather than stretching every line of the note.
const lineHeight = theme.space['5'];
const overhang = (lineHeight - badgeHeight) / 2;

export interface TestModeNoteProps {
  /** Under the centred error the pill sits above the words, so the whole note shares one axis. */
  centered?: boolean;
}

/**
 * The note under the list in test mode. The pill sits in the first line and the words run on after
 * it, then wrap under it. The pill is drawn over a gap of its own width left in the text, because
 * a view inside a text lines up on the baseline and clips the descenders below it.
 */
export function TestModeNote({ centered = false }: TestModeNoteProps) {
  const [pillWidth, setPillWidth] = useState(0);
  const onPill = (event: LayoutChangeEvent) => {
    setPillWidth(event.nativeEvent.layout.width);
  };
  if (centered) {
    return (
      <View testID="vault-test-note" style={styles.centeredNote}>
        <Badge variant="neutral" label={text.testMode} />
        <AppText variant="footnote" color="secondary" style={styles.centeredWords}>
          {text.testNote}
        </AppText>
      </View>
    );
  }
  return (
    <View testID="vault-test-note" style={styles.note}>
      <View style={styles.pill} onLayout={onPill}>
        <Badge variant="neutral" label={text.testMode} />
      </View>
      <AppText variant="footnote" color="secondary" style={styles.words}>
        <View
          testID="vault-test-note-gap"
          style={{ width: pillWidth + theme.space['1'], height: 1 }}
        />
        {text.testNote}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  // The kit insets the note 4 from the card edge.
  note: { marginLeft: theme.space['1'] },
  pill: { left: 0, position: 'absolute', top: overhang },
  words: { lineHeight },
  centeredNote: { alignItems: 'center', gap: theme.space['2'] },
  centeredWords: { lineHeight, textAlign: 'center' },
});
