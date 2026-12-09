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
      color="secondary"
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
    paddingTop: theme.space['4'],
  },
});
