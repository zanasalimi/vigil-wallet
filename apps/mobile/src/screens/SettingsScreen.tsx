import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { RadioCard } from '../components/RadioCard';
import { Row } from '../components/Row';
import { Sheet } from '../components/Sheet';
import { Toast } from '../components/Toast';
import { copy } from '../copy/copy';
import { theme } from '../theme';
import { useSettings, useWallet } from '../wallet/context';
import { autoLockChoices, type AutoLock } from '../wallet/settings';
import { Screen } from './Screen';

export interface SettingsScreenProps {
  onNetworks: () => void;
  onBackup: () => void;
  onReset: () => void;
  /** Only passed in development builds. */
  onVerification?: () => void;
}

export function SettingsScreen({
  onNetworks,
  onBackup,
  onReset,
  onVerification,
}: SettingsScreenProps) {
  const { vault, settings: store } = useWallet();
  const { mode, autoLock } = useSettings();
  const [picking, setPicking] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Read once per render: the native side is the only place that knows the enrolment.
  const biometrics = vault.capabilities().biometrics;
  const [biometricsOn, setBiometricsOn] = useState(() => vault.biometricsEnrolled());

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

        <AppText variant="footnote" color="secondary" style={styles.heading}>
          {copy.security.title}
        </AppText>
        <Row
          variant="setting"
          control="chevron"
          title={copy.security.autoLock}
          value={copy.security.autoLockValues[autoLock]}
          onPress={() => {
            setPicking(true);
          }}
          testID="settings-auto-lock"
        />
        <Row
          variant="setting"
          control="chevron"
          title={copy.security.changePin}
          onPress={() => {
            void vault.changePin().then((result) => {
              if (result === 'changed') setToast(copy.security.pinChanged);
            });
          }}
          testID="settings-change-pin"
        />
        <Row
          variant="setting"
          control="chevron"
          title={copy.security.recoveryPhrase}
          onPress={() => {
            void vault.showRecoveryPhrase();
          }}
          testID="settings-phrase"
        />
        <Row
          variant="setting"
          control="switch"
          title={copy.security.biometrics}
          {...(biometrics === 'none' ? { subtitle: copy.security.biometricsUnavailable } : {})}
          checked={biometricsOn}
          state={biometrics === 'none' ? 'disabled' : 'default'}
          onCheckedChange={(next) => {
            if (next) {
              void vault.enrolBiometrics().then((result) => {
                setBiometricsOn(result === 'enrolled');
              });
            } else {
              void vault.disableBiometrics().then(() => {
                setBiometricsOn(false);
              });
            }
          }}
          testID="settings-biometrics"
        />
        {/* Never shows whether a second PIN exists, so this screen reads the same in both wallets. */}
        <Row
          variant="setting"
          control="chevron"
          title={copy.security.secondPin}
          onPress={() => {
            void vault.setDuress();
          }}
          testID="settings-second-pin"
        />
        <Row
          variant="setting"
          control="chevron"
          title={copy.security.backup}
          onPress={onBackup}
          testID="settings-backup"
        />
        <Row
          variant="setting"
          control="chevron"
          title={copy.security.reset}
          onPress={onReset}
          testID="settings-reset"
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

      <Sheet
        visible={picking}
        title={copy.security.autoLock}
        onDismiss={() => {
          setPicking(false);
        }}
        actions={
          <Button
            label={copy.common.done}
            onPress={() => {
              setPicking(false);
            }}
          />
        }
      >
        {autoLockChoices.map((choice: AutoLock) => (
          <RadioCard
            key={choice}
            title={copy.security.autoLockValues[choice]}
            selected={choice === autoLock}
            onSelect={() => {
              store.set((value) => ({ ...value, autoLock: choice }));
            }}
            testID={`auto-lock-${choice}`}
          />
        ))}
      </Sheet>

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
  content: { paddingHorizontal: theme.space['screen-gutter'], gap: theme.space['2'] },
  heading: { marginTop: theme.space['4'] },
});
