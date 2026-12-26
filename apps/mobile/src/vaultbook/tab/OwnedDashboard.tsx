import { StyleSheet, View } from 'react-native';

import type { Alert } from '../../alerts/types';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Icon, type IconName } from '../../components/Icon';
import { Row } from '../../components/Row';
import { TokenAvatar } from '../../components/TokenAvatar';
import { SettingsGroup } from '../../components/SettingsGroup';
import { ProgressLine } from '../../components/ProgressLine';
import { BalanceText } from '../../components/BalanceText';
import { SectionHeader } from '../../components/SectionHeader';
import type { SlowOpPhase } from '../../components/slowOp';
import { vaultTabCopy } from '../../copy/vaults';
import { formatBalance } from '../../money/amount';
import { theme } from '../../theme';
import { avatarLogos, coinLogo, networkLogoOf } from '../../tokens/logos';
import { vaultChainId } from '../network';
import { formatCountdown } from '../../vaults/format';
import type { VaultNetwork, VaultSummary, VaultsSnapshot } from '../types';
import { IosDelayNote } from './IosDelayNote';
import { QueueCard } from './QueueCard';
import { VaultAlertNotice } from './VaultAlertNotice';

const text = vaultTabCopy.dashboard;

export interface OwnedDashboardProps {
  vault: VaultSummary;
  /** The name of the wallet that owns this vault, when it is known. */
  network: VaultNetwork;
  gas: VaultsSnapshot['gas'];
  offline: boolean;
  checkedAt: number | null;
  /** Unix seconds. */
  now: number;
  ios: boolean;
  /** A vault action is running; Withdraw shows its spinner. */
  busy: boolean;
  phase: SlowOpPhase;
  onWithdraw: () => void;
  onDeposit: () => void;
  onReplace: () => void;
  onMove: () => void;
  onHandover: () => void;
  onAddGuardian: () => void;
  onRelease: (nonce: bigint) => void;
  onKeepWaiting: () => void;
  onCheckLater: () => void;
  /** The open alert about this vault, which its card in the list already shows as changed. */
  alert?: Alert;
  onOpenAlert?: (key: string) => void;
}

function age(now: number, then: number): string {
  const seconds = Math.max(0, now - then);
  return seconds < 60 ? 'just now' : `${formatCountdown(seconds)} ago`;
}

/** One owned vault: its balance, guardian, queue and the few things an owner does with it. */
export function OwnedDashboard(props: OwnedDashboardProps) {
  const { vault, network, gas, now } = props;
  const glyph = (name: IconName) => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );
  const balance =
    vault.balance === null ? '' : formatBalance(vault.balance, network.decimals, network.symbol);
  const logo = coinLogo(network.symbol);
  const networkLogo = networkLogoOf(vaultChainId);
  const noGuardian = vault.status === 'no-guardian';
  const mismatch = vault.status === 'mismatch';
  const gasShort = gas.balance !== null && gas.balance < gas.perStop;
  const reason = noGuardian
    ? text.withdrawNeedsGuardian
    : gasShort
      ? text.withdrawNeedsGas
      : undefined;
  const pending = vault.status === 'waiting-to-join';
  const quiet =
    vault.status === 'not-reachable' && vault.readAt !== null
      ? text.guardianQuiet(formatCountdown(Math.max(0, now - vault.readAt)))
      : null;

  return (
    <View testID="vault-dashboard" style={styles.root}>
      <View style={styles.hero}>
        <BalanceText text={`${balance} ${network.symbol}`.trim()} animated />
      </View>
      <AppText variant="footnote" color="tertiary" style={styles.note}>
        {text.networkAndWait(network.name, vault.delayHours)}
      </AppText>
      {props.alert === undefined || props.onOpenAlert === undefined ? null : (
        <VaultAlertNotice alert={props.alert} onOpen={props.onOpenAlert} />
      )}
      {mismatch ? (
        <Banner
          variant="danger"
          title={text.mismatchTitle}
          message={text.mismatchBody}
          testID="mismatch-banner"
        />
      ) : (
        <View style={styles.actions}>
          <SettingsGroup testID="vault-actions">
            <Row
              variant="setting"
              surface="card"
              control="chevron"
              leading={glyph('receive')}
              title={text.deposit}
              onPress={props.onDeposit}
              testID="vault-deposit"
            />
            <Row
              variant="setting"
              surface="card"
              control="chevron"
              leading={glyph('send')}
              title={text.withdraw}
              {...(reason === undefined
                ? { value: text.waitsShort(vault.delayHours) }
                : { subtitle: reason })}
              state={props.busy || reason !== undefined ? 'disabled' : 'default'}
              onPress={props.onWithdraw}
              testID="vault-withdraw"
            />
            {noGuardian ? (
              <Row
                variant="setting"
                surface="card"
                control="chevron"
                leading={glyph('guardian')}
                title={text.addGuardian}
                subtitle={text.noGuardian}
                onPress={props.onAddGuardian}
                testID="vault-guardian"
              />
            ) : (
              <Row
                variant="setting"
                surface="card"
                control="chevron"
                leading={glyph('guardian')}
                title={text.guardianRow}
                value={vault.peerName}
                onPress={pending ? props.onHandover : props.onReplace}
                testID="vault-guardian"
              />
            )}
            <Row
              variant="setting"
              surface="card"
              control="chevron"
              leading={glyph('phone')}
              title={text.move}
              onPress={props.onMove}
              testID="vault-move"
            />
            <Row
              variant="setting"
              surface="card"
              leading={glyph('timer')}
              title={text.waitRow}
              value={text.waitHours(vault.delayHours)}
              testID="vault-wait"
            />
          </SettingsGroup>
        </View>
      )}
      {mismatch || quiet === null ? null : (
        <AppText variant="callout" color="secondary">
          {quiet}
        </AppText>
      )}

      {props.offline && props.checkedAt !== null ? (
        <AppText variant="callout" color="secondary" testID="offline-line">
          {vaultTabCopy.offlineBanner.message(age(now, props.checkedAt))}
        </AppText>
      ) : null}

      {vault.balance === null ? null : (
        <View style={styles.section}>
          <SectionHeader title={text.heldTitle} />
          <View style={styles.heldCard} testID="vault-held">
            <View style={styles.held}>
              <TokenAvatar
                size="sm"
                symbol={network.symbol}
                {...(logo === undefined ? {} : { logo })}
                {...(networkLogo === undefined ? {} : { networkLogo })}
              />
              <View style={styles.itemMain}>
                <AppText variant="headline">{text.heldCoin}</AppText>
                <AppText variant="callout" color="secondary">
                  {network.name}
                </AppText>
              </View>
              <AppText variant="headline" style={styles.tabular}>
                {`${balance} ${network.symbol}`}
              </AppText>
            </View>
            {vault.tokens.map((token) => {
              const art = avatarLogos(vaultChainId, token.address, token.symbol);
              return (
                <View key={token.address} style={styles.held} testID={`vault-held-${token.symbol}`}>
                  <TokenAvatar size="sm" symbol={token.symbol} {...art} />
                  <View style={styles.itemMain}>
                    <AppText variant="headline">{token.name}</AppText>
                    <AppText variant="callout" color="secondary">
                      {network.name}
                    </AppText>
                  </View>
                  <AppText variant="headline" style={styles.tabular}>
                    {`${formatBalance(token.balance, token.decimals, token.symbol)} ${token.symbol}`}
                  </AppText>
                </View>
              );
            })}
          </View>
        </View>
      )}

      {vault.queue.length === 0 ? null : (
        <View style={styles.section}>
          <SectionHeader title={text.queueTitle} />
          <View style={styles.queue}>
            {vault.queue.map((entry) => (
              <QueueCard
                key={String(entry.nonce)}
                entry={entry}
                symbol={network.symbol}
                decimals={network.decimals}
                networkName={network.name}
                delayHours={vault.delayHours}
                now={now}
                onRelease={props.onRelease}
              />
            ))}
          </View>
        </View>
      )}

      <ProgressLine
        phase={props.busy ? props.phase : 'idle'}
        words={text.sending}
        stuckWords={text.sending}
        actions={[
          { label: text.keepWaiting, onPress: props.onKeepWaiting },
          { label: text.checkLater, onPress: props.onCheckLater },
        ]}
      />
      {props.ios ? <IosDelayNote /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: theme.space['3'] },
  // The kit sets the amount 6 under the bar, its note 8 under that and the group 20 below the note.
  hero: { paddingTop: theme.space['1.5'] },
  note: { marginTop: -theme.space['1'] },
  actions: { marginTop: theme.space['2'] },
  // A section label brings its own 24 above and 8 below, so it takes the place of the 12 between blocks.
  section: { marginTop: -theme.space['3'] },
  queue: { gap: theme.space['3'] },
  header: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  name: { flex: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  empty: { gap: theme.space['1'] },
  item: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.md,
    flexDirection: 'row',
    gap: theme.space['3'],
    padding: theme.space['4'],
  },
  heldCard: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['1.5'],
  },
  held: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3.5'],
    minHeight: theme.size['row-min'],
  },
  itemMain: { flex: 1, gap: theme.space['0.5'] },
  itemEnd: { alignItems: 'flex-end' },
});
