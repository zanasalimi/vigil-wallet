import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { Icon } from '../components/Icon';
import { Row } from '../components/Row';
import { SettingsGroup } from '../components/SettingsGroup';
import { Toast } from '../components/Toast';
import { advancedSecurityCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';
import { SecondPasswordSheet } from './SecondPasswordSheet';

export interface AdvancedSecurityScreenProps {
  onBack: () => void;
  onSecondWallet: () => void;
}

/**
 * Two rows and nothing else. It has no on or off value, badge or count, so it reads the same
 * in both wallets and its mere presence says nothing about a second password.
 */
export function AdvancedSecurityScreen({ onBack, onSecondWallet }: AdvancedSecurityScreenProps) {
  const { vault } = useWallet();
  useSecureScreen(vault);
  const [setting, setSetting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const glyph = (name: 'mask' | 'wallet') => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );

  return (
    <Screen title={advancedSecurityCopy.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('mask')}
            title={advancedSecurityCopy.secondPassword}
            subtitle={advancedSecurityCopy.secondPasswordSubtitle}
            onPress={() => {
              setSetting(true);
            }}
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
      <SecondPasswordSheet
        visible={setting}
        onClose={() => {
          setSetting(false);
        }}
        onDone={setToast}
      />
      <Toast
        visible={toast !== null}
        message={toast ?? ''}
        onDismiss={() => {
          setToast(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
});
