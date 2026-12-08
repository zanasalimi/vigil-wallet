import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { theme } from '../theme';

/**
 * Covers every screen while the app is not in the foreground, so the app switcher
 * snapshot shows the mark and nothing else. Android and iOS both capture after the app
 * reports `inactive`, which is why that state is covered too.
 */
export function PrivacyCover({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <View
      testID="privacy-cover"
      style={styles.cover}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <AppText variant="title-1">Vigil</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.color.background.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
});
