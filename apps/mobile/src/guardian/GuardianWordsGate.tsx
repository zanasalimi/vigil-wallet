import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { Icon, type IconName } from '../components/Icon';
import { guardianWordsCopy } from '../copy/settings';
import { Screen } from '../screens/Screen';
import { useSecureScreen } from '../shell/useSecureScreen';
import { spring, theme } from '../theme';
import { useWallet } from '../wallet/context';

export interface GuardianWordsGateProps {
  /** Opens the guardian words window; joining waits until its check passes. */
  onBackUp: () => void;
  /** Leaves and joins nothing. The origin may say "You can join any time after backing up." */
  onCancel: () => void;
}

const cardStagger = 45;
// Past this the two cards no longer fit side by side without cutting words.
const stackFromFontScale = 1.3;

/** Written out here so the two sets are drawn the way the gate explains them. */
const cards: readonly {
  icon: IconName;
  title: string;
  body: string;
}[] = [
  {
    icon: 'wallet',
    title: guardianWordsCopy.gate.walletCardTitle,
    body: guardianWordsCopy.gate.walletCardBody,
  },
  {
    icon: 'shield',
    title: guardianWordsCopy.gate.guardianCardTitle,
    body: guardianWordsCopy.gate.guardianCardBody,
  },
];

/** Stops a join until the guardian words are backed up. There is no "later" in this path. */
export function GuardianWordsGate({ onBackUp, onCancel }: GuardianWordsGateProps) {
  const { vault } = useWallet();
  useSecureScreen(vault);
  const { fontScale, width } = useWindowDimensions();
  const stacked = fontScale > stackFromFontScale || width < theme.size['touch-min-android'] * 7;

  return (
    <Screen
      footer={
        <View style={styles.actions}>
          <Button label={guardianWordsCopy.gate.primary} onPress={onBackUp} testID="gate-back-up" />
          <Button
            label={guardianWordsCopy.gate.cancel}
            variant="ghost"
            onPress={onCancel}
            testID="gate-cancel"
          />
        </View>
      }
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <View style={styles.mark}>
          <GuardianMark size="md" mood="idle" decorative />
        </View>
        <AppText variant="title-1" accessibilityRole="header">
          {guardianWordsCopy.gate.title}
        </AppText>
        <AppText color="secondary">{guardianWordsCopy.gate.body}</AppText>
        <View
          accessibilityRole="list"
          accessibilityLabel={guardianWordsCopy.gate.list}
          testID="gate-cards"
          style={[styles.cards, { flexDirection: stacked ? 'column' : 'row' }]}
        >
          {cards.map((card, index) => (
            <Animated.View
              key={card.title}
              entering={rise(index)}
              accessible
              accessibilityLabel={`${card.title}. ${card.body}`}
              style={styles.card}
            >
              <Icon
                name={card.icon}
                size={theme.size['icon-md']}
                color={theme.color.text.primary}
              />
              <AppText variant="subhead" weight="600">
                {card.title}
              </AppText>
              <AppText variant="callout" color="secondary">
                {card.body}
              </AppText>
            </Animated.View>
          ))}
        </View>
        <AppText variant="footnote" color="secondary">
          {guardianWordsCopy.explainer}
        </AppText>
      </ScrollView>
    </Screen>
  );
}

function rise(index: number) {
  return FadeInDown.delay(index * cardStagger)
    .springify()
    .stiffness(spring('smooth').stiffness)
    .damping(spring('smooth').damping)
    .reduceMotion(ReduceMotion.System);
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
  mark: { alignItems: 'center', paddingTop: theme.space['6'] },
  cards: { gap: theme.space['3'] },
  card: {
    flex: 1,
    gap: theme.space['2'],
    padding: theme.space['4'],
    borderRadius: theme.radius.md,
    backgroundColor: theme.color.background['surface-1'],
  },
  actions: { gap: theme.space['2'] },
});
