import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '../components/AppText';
import { IconButton } from '../components/IconButton';
import { componentCopy } from '../copy/components';
import { footerInset } from '../layout/metrics';
import { useLayout } from '../layout/useLayout';
import { theme } from '../theme';

export interface ScreenProps {
  title?: string;
  onBack?: () => void;
  trailing?: ReactNode;
  /** `large` puts the title big and left-aligned under the bar, as the design system does for lists. */
  heading?: 'bar' | 'large';
  /** Pinned under the content, above the home indicator and the keyboard. */
  footer?: ReactNode;
  children: ReactNode;
}

/** Safe-area shell shared by every wallet screen. Edge-to-edge on Android, notch-aware on iOS. */
export function Screen({
  title,
  onBack,
  trailing,
  heading = 'bar',
  footer,
  children,
}: ScreenProps) {
  const { side, column, insets } = useLayout();
  const centred = Platform.OS === 'ios';
  const large = heading === 'large' && title !== undefined;
  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.fill}
      >
        <View
          style={[
            styles.column,
            { maxWidth: column, paddingHorizontal: side - theme.space['screen-gutter'] },
          ]}
        >
          {title === undefined && onBack === undefined ? null : (
            <View style={styles.header}>
              <View style={styles.side}>
                {onBack === undefined ? null : (
                  <IconButton
                    icon="chevron-left"
                    label={componentCopy.back}
                    onPress={onBack}
                    testID="nav-back"
                  />
                )}
              </View>
              {large ? (
                <View style={styles.spacer} />
              ) : (
                <AppText
                  variant="headline"
                  accessibilityRole="header"
                  numberOfLines={2}
                  style={[styles.title, { textAlign: centred ? 'center' : 'left' }]}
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
          {footer === undefined ? null : (
            <View style={[styles.footer, { paddingBottom: footerInset(insets.bottom) }]}>
              {footer}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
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
  title: { flex: 1 },
  fill: { flex: 1 },
  column: { alignSelf: 'center', flex: 1, width: '100%' },
  footer: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingTop: theme.space['3'],
  },
  largeTitle: {
    paddingBottom: theme.space['3'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingTop: theme.space['1'],
  },
});
