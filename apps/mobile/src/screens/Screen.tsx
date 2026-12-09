import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '../components/AppText';
import { IconButton } from '../components/IconButton';
import { theme } from '../theme';

export interface ScreenProps {
  title?: string;
  onBack?: () => void;
  trailing?: ReactNode;
  /** `large` puts the title big and left-aligned under the bar, as the design system does for lists. */
  heading?: 'bar' | 'large';
  children: ReactNode;
}

/** Safe-area shell shared by every wallet screen. Edge-to-edge on Android, notch-aware on iOS. */
export function Screen({ title, onBack, trailing, heading = 'bar', children }: ScreenProps) {
  const large = heading === 'large' && title !== undefined;
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      {title === undefined && onBack === undefined ? null : (
        <View style={styles.header}>
          <View style={styles.side}>
            {onBack === undefined ? null : (
              <IconButton icon="chevron-left" label="Back" onPress={onBack} testID="nav-back" />
            )}
          </View>
          {large ? (
            <View style={styles.spacer} />
          ) : (
            <AppText
              variant="headline"
              accessibilityRole="header"
              numberOfLines={2}
              style={styles.title}
            >
              {title}
            </AppText>
          )}
          <View style={[styles.side, styles.trailingSide]}>{trailing}</View>
        </View>
      )}
      {large ? (
        <AppText variant="title-1" accessibilityRole="header" style={styles.largeTitle}>
          {title}
        </AppText>
      ) : null}
      {children}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.color.background.canvas },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space['screen-gutter'],
    minHeight: theme.size['touch-min-android'] + theme.space['3'],
  },
  // A minimum, not a fixed width: a text button such as Lock must never be cut to fit.
  side: { minWidth: theme.size['touch-min-android'], alignItems: 'flex-start' },
  trailingSide: { alignItems: 'flex-end' },
  spacer: { flex: 1 },
  title: { flex: 1, textAlign: 'center' },
  largeTitle: {
    paddingBottom: theme.space['3'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingTop: theme.space['1'],
  },
});
