import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { vaultTabCopy } from '../../copy/vaults';
import { theme } from '../../theme';

const text = vaultTabCopy.intro;

export interface VaultIntroProps {
  /** Real-money vaults are not available: say so and point to the network setting. */
  mainnet: boolean;
  onStart: () => void;
  /** Opens the way to bring a vault this wallet already has keys for; only offered where a vault can be made. */
  onAddExisting?: () => void;
  onOpenNetworks: () => void;
}

/** The first thing the Vault tab shows: what a vault is and the three steps to have one. */
export function VaultIntro({ mainnet, onStart, onAddExisting, onOpenNetworks }: VaultIntroProps) {
  if (mainnet) {
    return (
      <View style={styles.card} testID="vault-intro-mainnet">
        <AppText variant="title-3" accessibilityRole="header">
          {text.mainnetTitle}
        </AppText>
        <AppText variant="callout" color="secondary">
          {text.mainnetBody}
        </AppText>
        <Button label={text.openNetworks} variant="secondary" onPress={onOpenNetworks} />
      </View>
    );
  }
  return (
    <View style={styles.card} testID="vault-intro">
      <AppText variant="title-3" accessibilityRole="header">
        {text.title}
      </AppText>
      <AppText variant="callout" color="secondary">
        {text.body}
      </AppText>
      <View style={styles.steps}>
        {text.steps.map((step, index) => (
          <View key={step.title} style={styles.step}>
            <AppText variant="headline" style={styles.number}>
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
      <Button label={text.start} onPress={onStart} />
      {onAddExisting === undefined ? null : (
        <Button label={vaultTabCopy.addExisting} variant="ghost" onPress={onAddExisting} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    gap: theme.space['3'],
    padding: theme.space['5'],
  },
  steps: { gap: theme.space['3'] },
  step: { alignItems: 'flex-start', flexDirection: 'row', gap: theme.space['3'] },
  number: { minWidth: theme.space['5'] },
  stepText: { flex: 1, gap: theme.space['0.5'] },
});
