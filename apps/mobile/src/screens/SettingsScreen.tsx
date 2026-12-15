import { useState } from 'react';
import Constants from 'expo-constants';
import { Children, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AlertSettingsRows } from '../alerts/AlertSettingsRows';
import { Button } from '../components/Button';
import { Icon, type IconName } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { Monogram } from '../components/Monogram';
import { RadioCard } from '../components/RadioCard';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { Sheet } from '../components/Sheet';
import { Toast } from '../components/Toast';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { duressCopy } from '../copy/duress';
import { DuressSetup } from '../duress/DuressSetup';
import { theme } from '../theme';
import { useConnectedApps } from '../walletconnect/useConnectedApps';
import { useAccounts, useSettings, useWallet } from '../wallet/context';
import { useShowRecoveryPhrase } from '../wallet/useShowRecoveryPhrase';
import { autoLockChoices, type AutoLock } from '../wallet/settings';
import { useTabBarClearance } from '../shell/FloatingTabBar';
import { Screen } from './Screen';

export interface SettingsScreenProps {
  onNetworks: () => void;
  onConnectedApps: () => void;
  onBackup: () => void;
  onVault: () => void;
  onSecondWallet: () => void;
  onReset: () => void;
  /** Only passed in development builds. */
  onVerification?: () => void;
}

export function SettingsScreen({
  onNetworks,
  onConnectedApps,
  onBackup,
  onVault,
  onSecondWallet,
  onReset,
  onVerification,
}: SettingsScreenProps) {
  const wallet = useWallet();
  const { vault, settings: store } = wallet;
  const showPhrase = useShowRecoveryPhrase();
  const clearance = useTabBarClearance();
  const { mode, autoLock } = useSettings();
  const [picking, setPicking] = useState(false);
  const [duress, setDuress] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Read once per render: the native side is the only place that knows the enrolment.
  const biometrics = vault.capabilities().biometrics;
  const [biometricsOn, setBiometricsOn] = useState(() => vault.biometricsEnrolled());

  const accounts = useAccounts();
  const connectedApps = useConnectedApps().sessions.length;
  const glyph = (name: IconName) => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );

  return (
    <Screen title="Settings" heading="large">
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: clearance }]}>
        {accounts.status === 'ready' ? (
          <Group>
            <View>
              <Row
                variant="contact"
                surface="card"
                title={accounts.active.name}
                subtitle={`${accounts.active.address.slice(0, 6)}…${accounts.active.address.slice(-4)}`}
                leading={<Monogram name={accounts.active.name} />}
                testID="settings-account"
              />
              <View style={styles.copy}>
                <IconButton
                  icon="copy"
                  label={copy.security.copyAddress}
                  testID="settings-copy-address"
                  onPress={() => {
                    wallet.clipboard.remember(accounts.active.address);
                    void wallet.platform.copyText(accounts.active.address).then(() => {
                      setToast(copy.receive.copied);
                    });
                  }}
                />
              </View>
            </View>
          </Group>
        ) : null}

        <SectionHeader title={copy.security.title} />
        <Group>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('clock')}
            title={copy.security.autoLock}
            value={copy.security.autoLockValues[autoLock]}
            onPress={() => {
              setPicking(true);
            }}
            testID="settings-auto-lock"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('lock')}
            title={copy.security.changePin}
            onPress={() => {
              void vault.changePassword().then((result) => {
                if (result === 'changed') setToast(copy.security.pinChanged);
              });
            }}
            testID="settings-change-pin"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('key')}
            title={copy.security.recoveryPhrase}
            onPress={showPhrase}
            testID="settings-phrase"
          />
          <Row
            variant="setting"
            surface="card"
            control="switch"
            leading={glyph('lock')}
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
            surface="card"
            control="chevron"
            leading={glyph('lock')}
            title={duressCopy.row}
            subtitle={duressCopy.rowSubtitle}
            onPress={() => {
              setDuress(true);
            }}
            testID="settings-second-pin"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('receive')}
            title={duressCopy.screenRow}
            subtitle={duressCopy.screenRowSubtitle}
            onPress={onSecondWallet}
            testID="settings-second-wallet"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('cloud')}
            title={copy.security.backup}
            onPress={onBackup}
            testID="settings-backup"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('vault')}
            title={copy.vault.settingsRow}
            onPress={onVault}
            testID="settings-vault"
          />
        </Group>

        <SectionHeader title={alertsCopy.settingsTitle} />
        <Group>
          <AlertSettingsRows />
        </Group>

        <SectionHeader title={copy.security.networksTitle} />
        <Group>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('globe')}
            title="Networks"
            value={mode === 'mainnet' ? copy.network.mainnetChip : copy.network.testnetChip}
            onPress={onNetworks}
            testID="settings-networks"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('scan')}
            title="Connected apps"
            {...(connectedApps > 0 ? { value: String(connectedApps) } : {})}
            onPress={onConnectedApps}
            testID="settings-connected-apps"
          />
        </Group>

        <SectionHeader title={copy.security.aboutTitle} />
        <Group>
          <Row
            variant="setting"
            surface="card"
            leading={glyph('info')}
            title={copy.security.version}
            value={Constants.expoConfig?.version ?? copy.security.versionUnknown}
            testID="settings-version"
          />
          {onVerification === undefined ? null : (
            <Row
              variant="setting"
              surface="card"
              control="chevron"
              leading={glyph('check')}
              title="Signed response checks"
              onPress={onVerification}
              testID="settings-verification"
            />
          )}
        </Group>

        <View style={styles.reset}>
          <Group>
            <Row
              variant="setting"
              surface="card"
              control="chevron"
              leading={glyph('warning')}
              title={copy.security.reset}
              onPress={onReset}
              testID="settings-reset"
            />
          </Group>
        </View>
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

      <DuressSetup
        visible={duress}
        onClose={() => {
          setDuress(false);
        }}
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

/** Rows on one rounded surface, with a hairline between them. */
function Group({ children }: { children: ReactNode }) {
  const items = Children.toArray(children);
  return (
    <View style={styles.group}>
      {items.map((child, index) => (
        <View key={index} style={index === 0 ? undefined : styles.divider}>
          {child}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
  group: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
  },
  divider: {
    borderTopColor: theme.color.border.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  copy: { position: 'absolute', right: theme.space['2'], top: theme.space['2'] },
  reset: { paddingTop: theme.space['6'] },
});
