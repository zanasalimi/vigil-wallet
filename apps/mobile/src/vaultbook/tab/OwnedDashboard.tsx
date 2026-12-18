import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Icon, type IconName } from '../../components/Icon';
import { Row } from '../../components/Row';
import { TokenAvatar } from '../../components/TokenAvatar';
import { SettingsGroup } from '../../components/SettingsGroup';
import { ProgressLine } from '../../components/ProgressLine';
import { RoleChip } from '../../components/RoleChip';
import { SectionHeader } from '../../components/SectionHeader';
import { Sheet } from '../../components/Sheet';
import type { SlowOpPhase } from '../../components/slowOp';
import { displayVaultName } from '../../components/vaultName';
import { vaultTabCopy } from '../../copy/vaults';
import { formatTokenDetail, formatTokenFixed, formatTokenList } from '../../money/amount';
import { theme } from '../../theme';
import { avatarLogos, coinLogo, networkLogoOf } from '../../tokens/logos';
import { vaultChainId } from '../network';
import { formatCountdown } from '../../vaults/format';
import type { QueuedWithdrawal, VaultNetwork, VaultSummary, VaultsSnapshot } from '../types';
import { IosDelayNote } from './IosDelayNote';

const text = vaultTabCopy.dashboard;

export interface OwnedDashboardProps {
  vault: VaultSummary;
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
  onTopUp: () => void;
  onReplace: () => void;
  onHandover: () => void;
  onAddGuardian: () => void;
  onRelease: (nonce: bigint) => void;
  onKeepWaiting: () => void;
  onCheckLater: () => void;
}

const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

function age(now: number, then: number): string {
  const seconds = Math.max(0, now - then);
  return seconds < 60 ? 'just now' : `${formatCountdown(seconds)} ago`;
}

/** One owned vault: its balance, guardian, queue and the few things an owner does with it. */
export function OwnedDashboard(props: OwnedDashboardProps) {
  const { vault, network, gas, now } = props;
  const [more, setMore] = useState(false);
  const glyph = (name: IconName) => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );
  const balance = vault.balance === null ? '' : formatTokenFixed(vault.balance, network.decimals);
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

  const item = (entry: QueuedWithdrawal) => {
    const left = entry.readyAt - now;
    return (
      <View key={String(entry.nonce)} style={styles.item} testID={`queue-${String(entry.nonce)}`}>
        <View style={styles.itemMain}>
          <AppText variant="headline">{`${formatTokenDetail(entry.value, network.decimals)} ${network.symbol}`}</AppText>
          <AppText variant="callout" color="secondary">
            {short(entry.to)}
          </AppText>
        </View>
        <View style={styles.itemEnd}>
          {left > 0 ? (
            <AppText variant="callout" style={styles.tabular}>
              {text.ready(formatCountdown(left))}
            </AppText>
          ) : (
            <Button
              label={text.release}
              variant="secondary"
              size="sm"
              width="auto"
              onPress={() => {
                props.onRelease(entry.nonce);
              }}
            />
          )}
        </View>
      </View>
    );
  };

  return (
    <View testID="vault-dashboard" style={styles.root}>
      <View style={styles.header}>
        <AppText variant="title-2" style={styles.name}>
          {displayVaultName(vault.name)}
        </AppText>
        <RoleChip role="owner" />
      </View>
      <AppText variant="display-md" accessibilityRole="header" style={styles.tabular}>
        {`${balance} ${network.symbol}`.trim()}
      </AppText>
      <AppText variant="callout" color="tertiary">
        {text.networkAndWait(network.name, vault.delayHours)}
      </AppText>
      {mismatch ? (
        <Banner
          variant="danger"
          title={text.mismatchTitle}
          message={text.mismatchBody}
          testID="mismatch-banner"
        />
      ) : (
        <SettingsGroup testID="vault-actions">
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
              onPress={props.onReplace}
              testID="vault-guardian"
            />
          )}
          <Row
            variant="setting"
            surface="card"
            leading={glyph('timer')}
            title={text.waitRow}
            value={text.waitHours(vault.delayHours)}
            testID="vault-wait"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('more')}
            title={text.more}
            onPress={() => {
              setMore(true);
            }}
            testID="vault-more"
          />
        </SettingsGroup>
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
        <>
          <SectionHeader title={text.heldTitle} />
          <View style={styles.heldCard} testID="vault-held">
            <View style={styles.held}>
              <TokenAvatar
                size="md"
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
                  <TokenAvatar size="md" symbol={token.symbol} {...art} />
                  <View style={styles.itemMain}>
                    <AppText variant="headline">{token.name}</AppText>
                    <AppText variant="callout" color="secondary">
                      {network.name}
                    </AppText>
                  </View>
                  <AppText variant="headline" style={styles.tabular}>
                    {`${formatTokenList(token.balance, token.decimals)} ${token.symbol}`}
                  </AppText>
                </View>
              );
            })}
          </View>
        </>
      )}

      <SectionHeader title={text.queueTitle} />
      {vault.queue.length === 0 ? (
        <View style={styles.empty}>
          <AppText variant="headline">{text.queueEmptyTitle}</AppText>
          <AppText variant="callout" color="secondary">
            {text.queueEmptyBody}
          </AppText>
        </View>
      ) : (
        vault.queue.map(item)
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
      <AppText variant="footnote" color="secondary">
        {text.gasLine}
      </AppText>
      {props.ios ? <IosDelayNote /> : null}

      <Sheet
        visible={more}
        title={text.moreTitle}
        onDismiss={() => {
          setMore(false);
        }}
      >
        <View style={styles.sheet}>
          <Button
            label={text.topUp}
            variant="secondary"
            onPress={() => {
              setMore(false);
              props.onTopUp();
            }}
          />
          <Button
            label={vault.legacyKey ? text.legacy : text.replace}
            variant="secondary"
            onPress={() => {
              setMore(false);
              props.onReplace();
            }}
          />
          {pending ? (
            <Button
              label={text.handover}
              variant="secondary"
              onPress={() => {
                setMore(false);
                props.onHandover();
              }}
            />
          ) : null}
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: theme.space['3'] },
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
    gap: theme.space['4'],
    padding: theme.space['4'],
  },
  held: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  itemMain: { flex: 1, gap: theme.space['0.5'] },
  itemEnd: { alignItems: 'flex-end' },
  sheet: { gap: theme.space['3'] },
});
