import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { theme } from '../theme';
import { Screen } from '../screens/Screen';
import { StepProgress, type StepProgressProps } from './StepProgress';

export interface StepLayoutProps {
  title: string;
  body?: string;
  children?: ReactNode;
  /** Pinned below the content, above the safe area. */
  actions?: ReactNode;
  testID?: string;
  /** Centred steps (making keys, done) sit mid-screen; the rest read from the top, left-aligned. */
  align?: 'start' | 'center';
  /** The guardian, drawn above the heading. */
  mark?: ReactNode;
  /** The large headline of the welcome step instead of a step title. */
  headline?: boolean;
  progress?: StepProgressProps;
}

/** The shape every onboarding step shares: a mark, a heading, a sentence, content and actions. */
export function StepLayout({
  title,
  body,
  children,
  actions,
  testID,
  align = 'start',
  mark,
  headline = false,
  progress,
}: StepLayoutProps) {
  const centered = align === 'center';
  const text = centered ? styles.centerText : undefined;
  return (
    <Screen>
      <View style={styles.fill} testID={testID}>
        {progress === undefined ? null : (
          <View style={styles.progress}>
            <StepProgress {...progress} />
          </View>
        )}
        <ScrollView
          contentContainerStyle={[
            styles.content,
            centered ? styles.contentCentered : undefined,
            mark !== undefined && headline ? styles.contentWithHero : undefined,
          ]}
        >
          {mark === undefined ? null : <View style={styles.mark}>{mark}</View>}
          <AppText
            variant={headline ? 'display-md' : 'title-1'}
            accessibilityRole="header"
            style={text}
          >
            {title}
          </AppText>
          {body === undefined ? null : (
            <AppText variant="body" color="secondary" style={text}>
              {body}
            </AppText>
          )}
          {children}
        </ScrollView>
        {actions === undefined ? null : <View style={styles.actions}>{actions}</View>}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  progress: {
    paddingHorizontal: theme.space['6'],
    paddingTop: theme.space['4'],
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: theme.space['6'],
    paddingTop: theme.space['8'],
    gap: theme.space['2.5'],
  },
  contentCentered: { alignItems: 'center', justifyContent: 'center', paddingTop: 0 },
  contentWithHero: { paddingTop: theme.space['10'] },
  centerText: { textAlign: 'center' },
  mark: { alignItems: 'center', alignSelf: 'center', paddingBottom: theme.space['8'] },
  actions: {
    paddingHorizontal: theme.space['6'],
    paddingBottom: theme.space['6'],
    gap: theme.space['2.5'],
  },
});
