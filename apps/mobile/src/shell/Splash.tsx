import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { GuardianMark } from '../components/GuardianMark';
import { copy } from '../copy/copy';
import { theme } from '../theme';

/** What shows while the wallet decides between onboarding and the lock: the guardian on black. */
export function Splash() {
  return (
    <View style={styles.screen} testID="booting">
      <GuardianMark size="lg" label={copy.splash.name} />
      <AppText
        variant="callout"
        weight="600"
        color="tertiary"
        style={styles.name}
        importantForAccessibility="no"
      >
        {copy.splash.name}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    alignItems: 'center',
    backgroundColor: theme.color.background.canvas,
    flex: 1,
    justifyContent: 'center',
  },
  name: { bottom: theme.space['12'] + theme.space['4'], position: 'absolute' },
});
