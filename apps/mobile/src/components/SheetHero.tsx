import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export interface SheetHeroProps {
  /** A logo, a mark or the eyes. Decorative, so it is the caller's job to hide it from readers. */
  lead: ReactNode;
  title: string;
  /** One or two sentences under the title. */
  body?: string;
  testID?: string;
}

/** The centred head of a notice sheet: a picture, a title and a sentence, as the kit draws it. */
export function SheetHero({ lead, title, body, testID = 'sheet-hero' }: SheetHeroProps) {
  return (
    <View style={styles.hero} testID={testID}>
      {lead}
      <AppText variant="sheet-title" accessibilityRole="header" style={styles.centred}>
        {title}
      </AppText>
      {body === undefined ? null : (
        <AppText variant="message" color="secondary" style={styles.centred}>
          {body}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    alignItems: 'center',
    gap: theme.space['2'],
    paddingHorizontal: theme.space['1'],
    paddingTop: theme.space['1.5'],
    paddingBottom: theme.space['1'],
  },
  centred: { textAlign: 'center' },
});
