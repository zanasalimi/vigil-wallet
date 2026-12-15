import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { protectionCopy } from '../copy/protection';
import { theme } from '../theme';
import { networkNameOf } from './networkName';
import { ProtectionPill } from './ProtectionPill';
import type { ProtectionStatus } from './status';

export interface ProtectionLineProps {
  status: ProtectionStatus;
  onPress?: () => void;
  testID?: string;
}

/**
 * The status in one row: the pill, and for a limited level the most severe reason beside it, so
 * the line says what is wrong and not only that something is.
 */
export function ProtectionLine({
  status,
  onPress,
  testID = 'protection-line',
}: ProtectionLineProps) {
  const first = status.level === 'limited' ? status.reasons[0] : undefined;
  const words =
    first === undefined
      ? null
      : protectionCopy.reason(first.reason, networkNameOf(first.chainId), null);
  return (
    <View testID={testID} style={styles.row}>
      <ProtectionPill
        level={status.level}
        {...(onPress === undefined ? {} : { onPress })}
        testID={`${testID}-pill`}
      />
      {words === null ? null : (
        <AppText
          variant="callout"
          color="secondary"
          style={styles.reason}
          testID={`${testID}-reason`}
        >
          {words.title}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
  reason: { flexShrink: 1 },
});
