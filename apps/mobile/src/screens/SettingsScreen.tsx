import { ScrollView, StyleSheet } from 'react-native';

import { Row } from '../components/Row';
import { copy } from '../copy/copy';
import { theme } from '../theme';
import { useSettings } from '../wallet/context';
import { Screen } from './Screen';

export interface SettingsScreenProps {
  onNetworks: () => void;
  /** Only passed in development builds. */
  onVerification?: () => void;
}

export function SettingsScreen({ onNetworks, onVerification }: SettingsScreenProps) {
  const { mode } = useSettings();
  return (
    <Screen title="Settings">
      <ScrollView contentContainerStyle={styles.content}>
        <Row
          variant="navigation"
          title="Networks"
          subtitle={mode === 'mainnet' ? copy.network.mainnetChip : copy.network.testnetChip}
          onPress={onNetworks}
          testID="settings-networks"
        />
        {onVerification === undefined ? null : (
          <Row
            variant="navigation"
            title="Signed response checks"
            onPress={onVerification}
            testID="settings-verification"
          />
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'], gap: theme.space['2'] },
});
