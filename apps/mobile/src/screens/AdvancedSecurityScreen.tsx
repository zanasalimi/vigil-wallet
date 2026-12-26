import { ScrollView, StyleSheet } from 'react-native';

import { Icon } from '../components/Icon';
import { Row } from '../components/Row';
import { SettingsGroup } from '../components/SettingsGroup';
import { advancedSecurityCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

export interface AdvancedSecurityScreenProps {
  onBack: () => void;
  onSecondPassword: () => void;
  onSecondWallet: () => void;
}

/**
 * Two rows and nothing else. It has no on or off value, badge or count, so it reads the same
 * in both wallets and its mere presence says nothing about a second password.
 */
export function AdvancedSecurityScreen({
  onBack,
  onSecondPassword,
  onSecondWallet,
}: AdvancedSecurityScreenProps) {
  const { vault } = useWallet();
  useSecureScreen(vault);
  const glyph = (name: 'mask' | 'wallet') => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );

  return (
    <Screen title={advancedSecurityCopy.title} onBack={onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('mask')}
            title={advancedSecurityCopy.secondPassword}
            subtitle={advancedSecurityCopy.secondPasswordSubtitle}
            onPress={onSecondPassword}
            testID="advanced-second-password"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('wallet')}
            title={advancedSecurityCopy.secondWallet}
            subtitle={advancedSecurityCopy.secondWalletSubtitle}
            onPress={onSecondWallet}
            testID="advanced-second-wallet"
          />
        </SettingsGroup>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'], paddingTop: theme.space['2'] },
});
