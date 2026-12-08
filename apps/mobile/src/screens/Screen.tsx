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
  children: ReactNode;
}

/** Safe-area shell shared by every wallet screen. Edge-to-edge on Android, notch-aware on iOS. */
export function Screen({ title, onBack, trailing, children }: ScreenProps) {
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      {title === undefined && onBack === undefined ? null : (
        <View style={styles.header}>
          <View style={styles.side}>
            {onBack === undefined ? null : (
              <IconButton icon="chevron-left" label="Back" onPress={onBack} testID="nav-back" />
            )}
          </View>
          <AppText
            variant="title-3"
            accessibilityRole="header"
            numberOfLines={1}
            style={styles.title}
          >
            {title}
          </AppText>
          <View style={styles.side}>{trailing}</View>
        </View>
      )}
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
    minHeight: theme.size['touch-min-android'],
  },
  side: { width: theme.size['touch-min-android'], alignItems: 'center' },
  title: { flex: 1, textAlign: 'center' },
});
