import { StyleSheet } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export interface SectionHeaderProps {
  title: string;
  testID?: string;
}

/** A quiet label over a group of rows, such as a day in Activity or a block of settings. */
export function SectionHeader({ title, testID }: SectionHeaderProps) {
  return (
    <AppText
      variant="footnote"
      weight="600"
      color="tertiary"
      accessibilityRole="header"
      style={styles.header}
      {...(testID === undefined ? {} : { testID })}
    >
      {title}
    </AppText>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingBottom: theme.space['2'],
    paddingHorizontal: theme.space['1'],
    // The kit sets a section label 24 below the group above and 8 over its own.
    paddingTop: theme.space['6'],
  },
});
