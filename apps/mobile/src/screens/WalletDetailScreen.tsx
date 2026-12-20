import { ScrollView, StyleSheet, View } from 'react-native';

import type { Wallet } from '../../modules/signer';
import { AddressBlock } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Identicon } from '../components/Identicon';
import { RoleChip } from '../components/RoleChip';
import { Row } from '../components/Row';
import { SettingsGroup } from '../components/SettingsGroup';
import { WalletChip } from '../components/WalletChip';
import { identiconSizes } from '../components/metrics';
import { detailCopy } from '../copy/addWallet';
import { walletCopy } from '../copy/wallets';
import { theme } from '../theme';
import { removalBlock } from '../wallet/removal';
import { Screen } from './Screen';

export interface WalletDetailScreenProps {
  wallet: Wallet;
  wallets: readonly Wallet[];
  /** The vault this wallet owns, by name, when it owns one. */
  vaultName: string | null;
  /** Connected apps that use this wallet. */
  apps: number;
  onBack: () => void;
  onCopy: () => void;
  onReceive: () => void;
  onRename: () => void;
  onRemove: () => void;
  onApps: () => void;
}

/** One wallet: its address, name, kind and what it owns, with the way to remove it. Public data only. */
export function WalletDetailScreen({
  wallet,
  wallets,
  vaultName,
  apps,
  onBack,
  onCopy,
  onReceive,
  onRename,
  onRemove,
  onApps,
}: WalletDetailScreenProps) {
  const watch = wallet.kind === 'watch';
  const kindWord = wallet.kind === 'derived' ? null : walletCopy.kind[wallet.kind];
  const blocked = removalBlock(wallet, wallets, vaultName);
  return (
    <Screen title={wallet.name} onBack={onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <View
          accessible
          accessibilityRole="header"
          accessibilityLabel={detailCopy.detailsFor(wallet.name, kindWord)}
          style={styles.header}
        >
          <Identicon address={wallet.address} size={identiconSizes.detail} />
          <AppText variant="title-2" style={styles.name}>
            {wallet.name}
          </AppText>
          <View style={styles.chips}>
            {wallet.kind === 'derived' ? null : (
              <WalletChip
                name={walletCopy.chip[wallet.kind]}
                address={wallet.address}
                kind={wallet.kind}
                testID="detail-kind"
              />
            )}
            {wallet.ownsVault ? <RoleChip role="owner" /> : null}
          </View>
        </View>

        <View style={styles.address}>
          <AddressBlock address={wallet.address} testID="detail-address" />
          <View style={styles.buttons}>
            <Button
              label={detailCopy.copy}
              variant="secondary"
              size="md"
              width="fill"
              hint={detailCopy.copyLabel}
              onPress={onCopy}
              testID="detail-copy"
            />
            {watch ? null : (
              <Button
                label={detailCopy.receive}
                variant="secondary"
                size="md"
                width="fill"
                onPress={onReceive}
                testID="detail-receive"
              />
            )}
          </View>
        </View>

        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            title={detailCopy.rows.name}
            value={wallet.name}
            onPress={onRename}
            testID="detail-name"
          />
          <Row
            variant="setting"
            surface="card"
            title={detailCopy.rows.type}
            value={detailCopy.type[wallet.kind]}
            testID="detail-type"
          />
          {vaultName === null ? null : (
            <Row
              variant="setting"
              surface="card"
              title={detailCopy.rows.owns}
              value={vaultName}
              testID="detail-owns"
            />
          )}
          {watch ? null : (
            <Row
              variant="setting"
              surface="card"
              control="chevron"
              title={detailCopy.rows.apps}
              value={detailCopy.apps(apps)}
              onPress={onApps}
              testID="detail-apps"
            />
          )}
        </SettingsGroup>

        {wallet.kind === 'imported' ? (
          <Banner
            variant="warning"
            title={detailCopy.importedNote.title}
            message={detailCopy.importedNote.message}
            testID="detail-imported-note"
          />
        ) : null}
        {watch ? (
          <Banner
            variant="info"
            title={detailCopy.watchNote.title}
            message={detailCopy.watchNote.message}
            testID="detail-watch-note"
          />
        ) : null}

        <View style={styles.remove}>
          <Button
            label={watch ? detailCopy.stopWatching : detailCopy.remove}
            variant="ghost-destructive"
            state={blocked === null ? 'default' : 'disabled'}
            onPress={onRemove}
            testID="detail-remove"
          />
          {blocked === null ? null : (
            <AppText variant="footnote" color="secondary" testID="detail-remove-reason">
              {blocked}
            </AppText>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: theme.space['5'],
    paddingBottom: theme.space['8'],
    paddingHorizontal: theme.space['screen-gutter'],
  },
  header: { alignItems: 'center', gap: theme.space['2'] },
  name: { textAlign: 'center' },
  chips: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  address: { gap: theme.space['3'] },
  buttons: { flexDirection: 'row', gap: theme.space['3'] },
  remove: { gap: theme.space['2'] },
});
