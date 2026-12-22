import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import Constants from 'expo-constants';
import { Linking, Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { AlertSettingsRows } from '../alerts/AlertSettingsRows';
import { useBackendStatus } from '../api/useBackendStatus';
import { Icon, type IconName } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { Identicon } from '../components/Identicon';
import { identiconSizes } from '../components/metrics';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { SettingsGroup } from '../components/SettingsGroup';
import { Toast } from '../components/Toast';
import { autoLockCopy, settingsCopy } from '../copy/settings';
import { chainsForMode } from '../chains/chains';
import { isBackedUp } from '../store/persona';
import { useProtectionStatus } from '../protection/source';
import { useServerReading } from '../protection/useServerReading';
import { useStore } from '../store/store';
import { guardedNames, guardsAVault } from '../vaultbook/bookStore';
import { withSystemUi } from '../shell/systemUi';
import { useDeviceCheck } from '../shell/useDeviceCheck';
import { useTabBarClearance } from '../shell/TabBar';
import { theme } from '../theme';
import { useConnectedApps } from '../walletconnect/useConnectedApps';
import { useAccounts, useSettings, useWallet } from '../wallet/context';
import { backupGaps } from '../wallet/backupSummary';
import { useHomeSelection } from '../wallet/useHomeSelection';
import { useWallets } from '../wallet/useWallets';
import { AutoLockSheet } from './AutoLockSheet';
import { Screen } from './Screen';
import { ScreenScroll } from './ScreenScroll';

export interface SettingsScreenProps {
  /** Opens the detail screen of the wallet the card shows. */
  onOpenWallet: (id: number) => void;
  onNetworks: () => void;
  onConnectedApps: () => void;
  onBackup: () => void;
  onChangePassword: () => void;
  onAdvancedSecurity: () => void;
  onReset: () => void;
  /** Opens the screen that lists why protection is limited, when the build has one. */
  onProtection?: () => void;
  /** Opens scrolled to the section that holds the alert switches, for the Alerts screen's gear. */
  section?: 'alerts';
}

export function SettingsScreen({
  onOpenWallet,
  onNetworks,
  onConnectedApps,
  onBackup,
  onChangePassword,
  onAdvancedSecurity,
  onReset,
  onProtection,
  section,
}: SettingsScreenProps) {
  const wallet = useWallet();
  const scroll = useRef<ComponentRef<typeof ScreenScroll>>(null);
  const [alertsY, setAlertsY] = useState<number | null>(null);
  useEffect(() => {
    if (section === 'alerts' && alertsY !== null)
      scroll.current?.scrollTo({ y: alertsY, animated: false });
  }, [section, alertsY]);
  const { vault, settings: store } = wallet;
  const clearance = useTabBarClearance();
  const { mode, autoLock } = useSettings();
  const [picking, setPicking] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // The native side is the only place that knows the enrolment, so it is read once per render.
  const biometrics = vault.capabilities().biometrics;
  const [biometricsOn, setBiometricsOn] = useState(() => vault.biometricsEnrolled());

  const deviceCheck = useDeviceCheck(vault);
  const accounts = useAccounts();
  const picked = useHomeSelection();
  // The card is the wallet picked in the Home pill; before the list is read it is the first signing wallet.
  const card =
    picked !== null
      ? { ...picked.lastWallet, id: Number(picked.lastWallet.id) }
      : accounts.status === 'ready'
        ? { id: Number(accounts.active.walletId), ...accounts.active }
        : null;
  const connectedApps = useConnectedApps().sessions.length;
  const serverKnown = useStore(wallet.backend.status, (status) => status.available);
  const backendReading = useBackendStatus();
  // The summary and the server row must not disagree: a server that does not answer the row's
  // own check is never "Protected", even when the last signed answer was good.
  const serverFine = serverKnown && backendReading !== 'unreachable';
  // The server answering is not enough: a watcher that has gone quiet means alerts may not arrive,
  // so protection is only claimed while the core's own status agrees.
  const status = useProtectionStatus();
  const coreLimited = status.level === 'limited' || status.level === 'offline';
  const serverReading = useServerReading();
  const backendLabel = settingsCopy.backendStatus[serverReading];
  const protectedNow = serverFine && !coreLimited;
  // A watcher that is only behind still leaves the checks before signing working, so it keeps its
  // own words instead of the unreliable-checks line.
  const checksImpaired = status.reasons.some(
    (entry) => entry.reason === 'simulation_unavailable' || entry.reason === 'backend_unverified',
  );
  const limitedWords = !serverFine
    ? settingsCopy.protectionSubtitle.limited
    : serverReading === 'limited' && checksImpaired
      ? settingsCopy.protectionSubtitle.checks
      : status.reasons.some((entry) => entry.reason === 'watcher_behind')
        ? settingsCopy.protectionSubtitle.watcher
        : settingsCopy.protectionSubtitle.other;
  const { value: backupValue, tone: backupTone } = useBackupValue();
  const guarding = useStore(wallet.book.store, (state) => guardsAVault(state.book));
  const book = useStore(wallet.book.store, (state) => state.book);
  const guarded = useMemo(() => guardedNames(book), [book]);
  const glyph = (name: IconName) => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );

  return (
    <Screen title={settingsCopy.title} heading="large" emptyBar>
      <ScreenScroll
        {...(section === 'alerts' ? { ref: scroll } : {})}
        testID="settings-scroll"
        contentContainerStyle={{ paddingBottom: clearance }}
      >
        {card === null ? (
          accounts.status === 'loading' ? (
            // The card keeps its place while the wallet is read, so nothing jumps when it arrives.
            <SettingsGroup>
              <View style={styles.account}>
                <Row
                  variant="contact"
                  surface="card"
                  state="loading"
                  title=""
                  testID="settings-account-loading"
                />
              </View>
            </SettingsGroup>
          ) : null
        ) : (
          <SettingsGroup>
            <View style={styles.account}>
              <Row
                variant="contact"
                surface="card"
                control="chevron"
                title={card.name}
                subtitle={`${card.address.slice(0, 6)}\u2026${card.address.slice(-4)}`}
                leading={<Identicon address={card.address} size={identiconSizes.card} />}
                onPress={() => {
                  onOpenWallet(card.id);
                }}
                testID="settings-account"
              />
              <View style={styles.copy}>
                <IconButton
                  icon="copy"
                  label={settingsCopy.copyAddress}
                  testID="settings-copy-address"
                  onPress={() => {
                    wallet.clipboard.remember(card.address);
                    void wallet.platform.copyText(card.address).then(() => {
                      setToast(settingsCopy.copied);
                    });
                  }}
                />
              </View>
            </View>
          </SettingsGroup>
        )}

        <SectionHeader title={settingsCopy.groups.wallet} />
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('key')}
            title={settingsCopy.backupRow}
            subtitle={settingsCopy.backupSubtitle}
            value={backupValue}
            valueTone={backupTone}
            onPress={onBackup}
            testID="settings-backup"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('globe')}
            title={settingsCopy.networksRow}
            subtitle={settingsCopy.networksSubtitle(
              mode === 'mainnet' ? 'Real money' : 'Test mode',
              chainsForMode(mode).length,
            )}
            onPress={onNetworks}
            testID="settings-networks"
          />
        </SettingsGroup>

        <SectionHeader title={settingsCopy.groups.security} />
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('lock')}
            title={settingsCopy.changePasswordRow}
            subtitle={settingsCopy.changePasswordSubtitle}
            onPress={onChangePassword}
            testID="settings-change-password"
          />
          <Row
            variant="setting"
            surface="card"
            control="switch"
            leading={glyph('faceid')}
            title={
              Platform.OS === 'ios'
                ? settingsCopy.biometricsRow.ios
                : settingsCopy.biometricsRow.android
            }
            subtitle={
              biometrics === 'none'
                ? Platform.OS === 'ios'
                  ? settingsCopy.biometricsNone.ios
                  : settingsCopy.biometricsNone.android
                : !biometricsOn && vault.biometricsOffByChange()
                  ? settingsCopy.biometricsChangedNote
                  : settingsCopy.biometricsSubtitle
            }
            checked={biometricsOn}
            state={biometrics === 'none' ? 'disabled' : 'default'}
            onCheckedChange={(next) => {
              if (next) {
                void vault.enrolBiometrics().then((result) => {
                  setBiometricsOn(result === 'enrolled');
                });
              } else {
                // The signer asks for the password in its own window before it turns anything off.
                void vault.disableBiometrics().then((result) => {
                  if (result === 'disabled') setBiometricsOn(false);
                });
              }
            }}
            testID="settings-biometrics"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('timer')}
            title={settingsCopy.autoLockRow}
            value={autoLockCopy.choices[autoLock]}
            onPress={() => {
              setPicking(true);
            }}
            testID="settings-auto-lock"
          />
        </SettingsGroup>

        <View
          testID="settings-protection-section"
          onLayout={(event: LayoutChangeEvent) => {
            setAlertsY(event.nativeEvent.layout.y);
          }}
        >
          <SectionHeader title={settingsCopy.groups.protection} />
        </View>
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            // While everything is checked there is nothing to open, as in the design. A limited
            // state keeps its way in, because that is where the reason is explained.
            {...(onProtection === undefined || protectedNow
              ? {}
              : { control: 'chevron' as const, onPress: onProtection })}
            leading={glyph('shieldCheck')}
            title={settingsCopy.protectionRow}
            subtitle={protectedNow ? settingsCopy.protectionSubtitle.safe : limitedWords}
            valueTone={protectedNow ? 'positive' : 'warning'}
            value={protectedNow ? settingsCopy.protection.safe : settingsCopy.protection.limited}
            testID="settings-protection"
          />
          {deviceCheck === null ? null : (
            <Row
              variant="setting"
              surface="card"
              leading={glyph('phone')}
              title={settingsCopy.deviceCheck.title}
              subtitle={
                deviceCheck === 'passed' || deviceCheck === 'modified'
                  ? settingsCopy.deviceCheck.subtitle[deviceCheck](Platform.OS === 'ios')
                  : settingsCopy.deviceCheck.subtitle[deviceCheck]
              }
              value={settingsCopy.deviceCheck.value[deviceCheck]}
              valueTone={
                deviceCheck === 'passed'
                  ? 'positive'
                  : deviceCheck === 'unknown'
                    ? 'default'
                    : 'danger'
              }
              testID="settings-device-check"
            />
          )}
          <AlertSettingsRows />
        </SettingsGroup>

        {guarding ? (
          <>
            <SectionHeader title={settingsCopy.groups.guardian} />
            <SettingsGroup>
              <Row
                variant="setting"
                surface="card"
                control="chevron"
                leading={glyph('guardian')}
                title={settingsCopy.guardianRow}
                subtitle={settingsCopy.guardianSubtitle(guarded)}
                onPress={onBackup}
                testID="settings-guardian-key"
              />
            </SettingsGroup>
          </>
        ) : null}

        <SectionHeader title={settingsCopy.groups.connections} />
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('link')}
            title={settingsCopy.connectedApps}
            {...(connectedApps > 0 ? { value: String(connectedApps) } : {})}
            onPress={onConnectedApps}
            testID="settings-connected-apps"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('shield')}
            title={settingsCopy.backendRow}
            subtitle={settingsCopy.backendSubtitle}
            fitSubtitle
            value={backendLabel}
            // Anything short of working is drawn in amber, so a server that cannot help stands out.
            valueTone={
              backendLabel === settingsCopy.backendStatus.limited ||
              backendLabel === settingsCopy.backendStatus.unreachable
                ? 'warning'
                : 'default'
            }
            valueReserve={Object.values(settingsCopy.backendStatus)}
            onPress={onNetworks}
            testID="settings-backend"
          />
        </SettingsGroup>

        <SectionHeader title={settingsCopy.groups.advanced} />
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('settings')}
            title={settingsCopy.advancedSecurityRow}
            subtitle={settingsCopy.advancedSecuritySubtitle}
            onPress={onAdvancedSecurity}
            testID="settings-advanced-security"
          />
        </SettingsGroup>

        <SectionHeader title={settingsCopy.groups.about} />
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            leading={glyph('info')}
            title={settingsCopy.version}
            value={Constants.expoConfig?.version ?? settingsCopy.versionUnknown}
            testID="settings-version"
          />
          <Row
            variant="setting"
            surface="card"
            leading={glyph('star')}
            title={settingsCopy.sourceRow}
            value={settingsCopy.sourceValue}
            onPress={() => {
              void withSystemUi(() => Linking.openURL(settingsCopy.sourceUrl));
            }}
            testID="settings-source"
          />
        </SettingsGroup>

        <View style={styles.reset}>
          <SettingsGroup>
            <Row
              variant="setting"
              surface="card"
              control="chevron"
              leading={
                <Icon
                  name="delete"
                  size={theme.size['icon-md']}
                  color={theme.color.status.danger}
                />
              }
              title={settingsCopy.erase}
              destructive
              onPress={onReset}
              testID="settings-erase"
            />
          </SettingsGroup>
        </View>
      </ScreenScroll>

      <AutoLockSheet
        visible={picking}
        value={autoLock}
        onChange={(choice) => {
          store.set((value) => ({ ...value, autoLock: choice }));
        }}
        onDismiss={() => {
          setPicking(false);
        }}
      />

      <Toast
        visible={toast !== null}
        bottomOffset={theme.size['nav-bar']}
        message={toast ?? ''}
        onDismiss={() => {
          setToast(null);
        }}
      />
    </Screen>
  );
}

/** Backup is one word on this row: the hub has the detail, and nothing here is colour only. */
function useBackupValue(): { value: string; tone: 'positive' | 'warning' | 'default' } {
  const { persona, book } = useWallet();
  const backup = useStore(persona, (data) => data.backup);
  const guardianWords = useStore(persona, (data) => data.guardianWords);
  const guarding = useStore(book.store, (state) => guardsAVault(state.book));
  const { state: wallets } = useWallets();
  if (!isBackedUp(backup)) return { value: settingsCopy.backupValue.missing, tone: 'warning' };
  const gaps = backupGaps(backup, {
    fileStale: wallets.status === 'ready' && wallets.backupStale,
    guarding,
    guardianDone: guardianWords.state === 'checked',
  });
  return gaps.length > 0
    ? { value: settingsCopy.backupValue.partial, tone: 'warning' }
    : { value: settingsCopy.backupValue.done, tone: 'positive' };
}

const styles = StyleSheet.create({
  // The kit's card pads the 68 point wallet row by 6 above and below: 80 in all.
  account: { justifyContent: 'center', paddingVertical: theme.space['1.5'] },
  // Centred on the row and inset 16, as the kit sets the copy button inside its card.
  copy: {
    position: 'absolute',
    right: theme.space['4'],
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  reset: { paddingTop: theme.space['6'] },
});
