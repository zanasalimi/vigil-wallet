import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { theme } from '../theme';
import { Screen } from '../screens/Screen';

export interface StepLayoutProps {
  title: string;
  body?: string;
  children?: ReactNode;
  /** Pinned below the content, above the safe area. */
  actions?: ReactNode;
  testID?: string;
}

/** The shape every onboarding step shares: a heading, a sentence, content and actions. */
export function StepLayout({ title, body, children, actions, testID }: StepLayoutProps) {
  return (
    <Screen>
      <View style={styles.fill} testID={testID}>
        <ScrollView contentContainerStyle={styles.content}>
          <AppText variant="title-1" accessibilityRole="header">
            {title}
          </AppText>
          {body === undefined ? null : (
            <AppText variant="body" color="secondary">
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
  content: {
    flexGrow: 1,
    paddingHorizontal: theme.space['screen-gutter'],
    paddingTop: theme.space['6'],
    gap: theme.space['4'],
  },
  actions: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['3'],
  },
});
