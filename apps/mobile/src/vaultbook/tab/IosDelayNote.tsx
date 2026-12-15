import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Icon } from '../../components/Icon';
import { vaultTabCopy } from '../../copy/vaults';
import { theme } from '../../theme';

/** iPhone has no push yet, so vault screens carry this permanent footnote. */
export function IosDelayNote() {
  return (
    <View testID="ios-delay-note" style={styles.row}>
      <Icon name="info" size={theme.size['icon-sm']} color={theme.color.text.secondary} />
      <AppText variant="footnote" color="secondary" style={styles.text}>
        {vaultTabCopy.iosNote.message}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'flex-start', flexDirection: 'row', gap: theme.space['2'] },
  text: { flex: 1 },
});
