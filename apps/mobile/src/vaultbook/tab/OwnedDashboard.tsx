import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ProgressLine } from '../../components/ProgressLine';
import { RoleChip } from '../../components/RoleChip';
import { SectionHeader } from '../../components/SectionHeader';
import { Sheet } from '../../components/Sheet';
import type { SlowOpPhase } from '../../components/slowOp';
import { displayVaultName } from '../../components/vaultName';
import { vaultTabCopy } from '../../copy/vaults';
import { formatTokenDetail } from '../../money/amount';
import { theme } from '../../theme';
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
  const balance = vault.balance === null ? '' : formatTokenDetail(vault.balance, network.decimals);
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
      <AppText variant="callout" color="secondary">
        {text.network(network.name)}
      </AppText>
      <AppText variant="display-md" accessibilityRole="header" style={styles.tabular}>
        {`${balance} ${network.symbol}`.trim()}
      </AppText>
      <AppText variant="callout" color="secondary">
        {text.waitsFor(vault.delayHours)}
      </AppText>
      <AppText variant="callout" color="secondary">
        {text.concept}
      </AppText>

      {mismatch ? (
        <Banner
          variant="danger"
          title={text.mismatchTitle}
          message={text.mismatchBody}
          testID="mismatch-banner"
        />
      ) : null}

      {mismatch ? null : (
        <View style={styles.guardian}>
          {noGuardian ? (
            <View style={styles.guardianRow}>
              <AppText variant="callout" style={styles.name}>
                {text.noGuardian}
              </AppText>
              <Button
                label={text.addGuardian}
                variant="secondary"
                size="sm"
                width="auto"
                onPress={props.onAddGuardian}
              />
            </View>
          ) : (
            <AppText variant="callout">{text.guardianLine(vault.peerName)}</AppText>
          )}
          {quiet === null ? null : (
            <AppText variant="callout" color="secondary">
              {quiet}
            </AppText>
          )}
        </View>
      )}

      {props.offline && props.checkedAt !== null ? (
        <AppText variant="callout" color="secondary" testID="offline-line">
          {vaultTabCopy.offlineBanner.message(age(now, props.checkedAt))}
        </AppText>
      ) : null}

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

      {mismatch ? null : (
        <View style={styles.actions}>
          <Button
            label={text.withdraw}
            state={props.busy ? 'loading' : reason === undefined ? 'default' : 'disabled'}
            {...(reason === undefined ? {} : { reason })}
            onPress={props.onWithdraw}
          />
          <ProgressLine
            phase={props.busy ? props.phase : 'idle'}
            words={text.sending}
            stuckWords={text.sending}
            actions={[
              { label: text.keepWaiting, onPress: props.onKeepWaiting },
              { label: text.checkLater, onPress: props.onCheckLater },
            ]}
          />
          <Button
            label={text.more}
            variant="ghost"
            onPress={() => {
              setMore(true);
            }}
          />
        </View>
      )}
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
  guardian: { gap: theme.space['1'] },
  guardianRow: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  empty: { gap: theme.space['1'] },
  item: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.md,
    flexDirection: 'row',
    gap: theme.space['3'],
    padding: theme.space['4'],
  },
  itemMain: { flex: 1, gap: theme.space['0.5'] },
  itemEnd: { alignItems: 'flex-end' },
  actions: { gap: theme.space['3'] },
  sheet: { gap: theme.space['3'] },
});
