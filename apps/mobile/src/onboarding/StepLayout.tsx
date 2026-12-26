import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useLargeText } from '../components/a11y';
import { AppText } from '../components/AppText';
import { FocusedHeading } from '../components/FocusedHeading';
import { IconButton } from '../components/IconButton';
import { componentCopy } from '../copy/components';
import { useLayout } from '../layout/useLayout';
import { Reveal } from '../motion/Reveal';
import { theme } from '../theme';
import { Screen } from '../screens/Screen';
import { onboardingMetrics, useOnboardingMetrics } from './metrics';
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
  /** Overrides the gap between the mark and the heading. */
  markGap?: number;
  /** Space above the mark; the kit's plates and eyes start a little below the page top. */
  markTop?: number;
  /** Centred steps sit mid-screen by default; `top` starts them at the top like the kit's device pages. */
  anchor?: 'middle' | 'top';
  /** The large headline of the welcome step instead of a step title. */
  headline?: boolean;
  progress?: StepProgressProps;
  /** A line centred in the top bar, such as "Step 1 of 2", for a flow with no progress segments. */
  barTitle?: string;
  /** Shows the back chevron in the top bar. */
  onBack?: () => void;
  /** Shows a close control in the top bar, trailing, for a flow that asks before it is left. */
  onClose?: () => void;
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
  markGap,
  markTop,
  anchor = 'middle',
  headline = false,
  progress,
  barTitle,
  onBack,
  onClose,
}: StepLayoutProps) {
  const metrics = useOnboardingMetrics();
  const { compactHeight } = useLayout();
  const centered = align === 'center';
  // At large text sizes a pinned footer would leave almost no room to read, so it scrolls.
  const scrollActions = useLargeText();
  const text = centered ? styles.centerText : undefined;
  const bar =
    progress !== undefined ||
    barTitle !== undefined ||
    onBack !== undefined ||
    onClose !== undefined;
  let index = 0;
  const next = () => index++;
  // A fragment would otherwise arrive as one piece, so its buttons would sit flush with no gap.
  const actionPieces = Children.toArray(actions).flatMap((piece) =>
    isValidElement<{ children?: ReactNode }>(piece) && piece.type === Fragment
      ? Children.toArray(piece.props.children)
      : [piece],
  );

  const pieces = (
    <>
      {mark === undefined ? null : (
        <Reveal
          index={next()}
          style={[
            styles.mark,
            {
              paddingTop: markTop ?? metrics.welcomeMarkTop,
              paddingBottom:
                markGap ?? (centered ? metrics.centredTitleGap : metrics.welcomeMarkBelow),
            },
          ]}
        >
          {mark}
        </Reveal>
      )}
      <Reveal index={next()}>
        <FocusedHeading
          variant={headline ? (compactHeight ? 'display-sm' : 'display-md') : 'title-1'}
          style={text}
        >
          {title}
        </FocusedHeading>
      </Reveal>
      {body === undefined ? null : (
        <Reveal index={next()}>
          <AppText variant="body" color="secondary" style={text}>
            {body}
          </AppText>
        </Reveal>
      )}
      {children === undefined ? null : (
        <Reveal index={next()} style={styles.children}>
          {children}
        </Reveal>
      )}
    </>
  );
  const actionRows = actionPieces.map((piece, position) => (
    <Reveal key={position} index={next()}>
      {piece}
    </Reveal>
  ));

  return (
    <Screen>
      <View style={styles.fill} testID={testID}>
        {bar ? (
          <View style={styles.bar}>
            <View style={styles.side}>
              {onBack === undefined ? null : (
                <IconButton
                  icon="back"
                  label={componentCopy.back}
                  onPress={onBack}
                  testID="onboarding-back"
                />
              )}
            </View>
            <View style={styles.progress}>
              {progress === undefined ? null : <StepProgress {...progress} />}
              {barTitle === undefined ? null : (
                <AppText variant="headline" style={styles.barTitle} testID="onboarding-bar-title">
                  {barTitle}
                </AppText>
              )}
            </View>
            <View style={styles.side}>
              {onClose === undefined ? null : (
                <IconButton
                  icon="close"
                  label={componentCopy.close}
                  onPress={onClose}
                  testID="onboarding-close"
                />
              )}
            </View>
          </View>
        ) : null}
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          testID={testID === undefined ? undefined : `${testID}-scroll`}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={[
            styles.content,
            bar
              ? { paddingTop: metrics.contentBelowBar }
              : { paddingTop: metrics.contentWithoutBar },
            centered && anchor === 'middle' ? styles.contentCentered : undefined,
            centered ? styles.contentCenteredItems : undefined,
          ]}
        >
          {pieces}
          {scrollActions && actions !== undefined ? (
            <View style={styles.scrolledActions}>{actionRows}</View>
          ) : null}
        </ScrollView>
        {!scrollActions && actions !== undefined ? (
          <View
            testID={testID === undefined ? undefined : `${testID}-actions`}
            style={[styles.actions, compactHeight ? styles.actionsCompact : null]}
          >
            {actionRows}
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2.5'],
    height: onboardingMetrics.topBar,
    paddingHorizontal: theme.space['3'],
  },
  side: { alignItems: 'center', justifyContent: 'center', width: theme.size['touch-min-android'] },
  progress: { flex: 1 },
  barTitle: { textAlign: 'center' },
  content: {
    flexGrow: 1,
    paddingHorizontal: theme.space['6'],
    gap: theme.space['2.5'],
  },
  contentCentered: { justifyContent: 'center', paddingTop: 0 },
  contentCenteredItems: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
  mark: { alignItems: 'center', alignSelf: 'center' },
  children: { alignSelf: 'stretch', gap: theme.space['2.5'] },
  scrolledActions: {
    gap: theme.space['2.5'],
    paddingBottom: theme.space['6'],
    paddingTop: theme.space['4'],
  },
  actionsCompact: { paddingBottom: theme.space['6'] },
  actions: {
    paddingHorizontal: theme.space['6'],
    paddingBottom: theme.space['10'],
    gap: theme.space['2.5'],
  },
});
