import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { vaultActionCopy } from '../../copy/vaultActions';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';

const text = vaultActionCopy.move;

export interface MoveViewProps {
  vaultName: string;
  onErase: () => void;
  onBack: () => void;
}

/**
 * Moving an owner is a restore: the owner key comes from the wallet words, so nothing is sent
 * between the phones. The old phone keeps the vault until its wallet is erased.
 */
export function MoveView({ vaultName, onErase, onBack }: MoveViewProps) {
  return (
    <Screen title={text.title} onBack={onBack}>
      <ScreenScroll>
        <View style={styles.block}>
          <AppText variant="title-2" accessibilityRole="header">
            {text.heading(vaultName)}
          </AppText>
          <AppText color="secondary">{text.body}</AppText>
        </View>
        <View style={styles.card} testID="move-steps">
          {text.steps.map((step, index) => (
            <View key={step.title} style={styles.step}>
              <AppText variant="headline" color="tertiary" style={styles.number}>
                {String(index + 1)}
              </AppText>
              <View style={styles.stepText}>
                <AppText variant="headline">{step.title}</AppText>
                <AppText variant="callout" color="secondary">
                  {step.body}
                </AppText>
              </View>
            </View>
          ))}
        </View>
        <Banner variant="warning" title={text.warnTitle} message={text.warnBody} />
        <Button label={text.erase} variant="secondary" width="full" onPress={onErase} />
      </ScreenScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: theme.space['2'] },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    gap: theme.space['4'],
    padding: theme.space['4'],
  },
  step: { flexDirection: 'row', gap: theme.space['3'] },
  number: { width: theme.space['5'] },
  stepText: { flex: 1, gap: theme.space['0.5'] },
});
