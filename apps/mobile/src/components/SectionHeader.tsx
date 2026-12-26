import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';

export interface SectionHeaderProps {
  title: string;
  /** A short verb at the trailing edge, such as Edit, that changes what the rows below do. */
  action?: { label: string; onPress: () => void };
  testID?: string;
}

/** A quiet label over a group of rows, such as a day in Activity or a block of settings. */
export function SectionHeader({ title, action, testID }: SectionHeaderProps) {
  const label = (
    <AppText
      variant="footnote"
      weight="600"
      color="tertiary"
      accessibilityRole="header"
      style={action === undefined ? styles.header : [styles.header, styles.grow]}
      {...(testID === undefined ? {} : { testID })}
    >
      {title}
    </AppText>
  );
  if (action === undefined) return label;
  return (
    <View style={styles.row}>
      {label}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        onPress={() => {
          haptic('selection');
          action.onPress();
        }}
        hitSlop={{ left: theme.space['2'], right: theme.space['2'] }}
        style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}
        testID={testID === undefined ? 'section-action' : `${testID}-action`}
      >
        <AppText variant="footnote" weight="600">
          {action.label}
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingBottom: theme.space['2'],
    paddingHorizontal: theme.space['1'],
    // The kit sets a section label 24 below the group above and 8 over its own.
    paddingTop: theme.space['6'],
  },
  row: { alignItems: 'flex-end', flexDirection: 'row' },
  grow: { flex: 1 },
  // Same padding as the label, so the two share a baseline and the target is over 44 tall.
  action: {
    justifyContent: 'center',
    paddingBottom: theme.space['2'],
    paddingHorizontal: theme.space['1'],
    paddingTop: theme.space['6'],
  },
  pressed: { opacity: theme.opacity.dimmed },
});
