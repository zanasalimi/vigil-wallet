import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { IconPlate } from '../components/IconPlate';
import { secondPasswordCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

export interface SecondPasswordIntroScreenProps {
  onBack: () => void;
  onStart: () => void;
}

// Under the plate's own margin of 36 above and 28 below, as the kit draws it.
const plateAbove = theme.space['8'] + theme.space['1'];
// The kit keeps the button 34 above the bottom edge on every phone.
const footerClearance = theme.space['8'] + theme.space['0.5'];
const plateBelow = theme.space['6'] + theme.space['1'];

/**
 * What a second password is, before anything is asked. It reads the same in both wallets and says
 * nothing about whether one is already set, so opening it tells a person looking over the phone nothing.
 */
export function SecondPasswordIntroScreen({ onBack, onStart }: SecondPasswordIntroScreenProps) {
  const { vault } = useWallet();
  useSecureScreen(vault);
  const copy = secondPasswordCopy.intro;
  return (
    <Screen
      title={secondPasswordCopy.title}
      onBack={onBack}
      footerClearance={footerClearance}
      footer={<Button label={copy.start} onPress={onStart} />}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <View style={styles.plate}>
          <IconPlate icon="mask" />
        </View>
        <AppText variant="title-1" accessibilityRole="header" style={styles.heading}>
          {copy.title}
        </AppText>
        <AppText variant="lead" color="secondary" style={styles.body}>
          {copy.body}
        </AppText>
        <View style={styles.points}>
          {copy.points.map((point) => (
            <View key={point.text} style={styles.point}>
              <Icon
                name={point.icon}
                size={theme.size['icon-field']}
                color={theme.color.text.primary}
                testID="intro-point-icon"
              />
              <AppText variant="callout" color="secondary" style={styles.pointText}>
                {point.text}
              </AppText>
            </View>
          ))}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
  plate: { paddingBottom: plateBelow, paddingTop: plateAbove },
  heading: { paddingTop: theme.space['2.5'] },
  body: { paddingTop: theme.space['10'] },
  points: { gap: theme.space['0.5'], paddingTop: plateBelow },
  point: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['touch-min-ios'],
    paddingVertical: theme.space['1.5'],
  },
  pointText: { flex: 1 },
});
