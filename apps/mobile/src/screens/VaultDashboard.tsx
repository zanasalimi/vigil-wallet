import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { parseRecipient } from '../address/address';
import { depositCode } from '../address/eip681';
import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { actionState, Button, type ButtonState } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { GuardPill } from '../components/GuardPill';
import { QrCode } from '../components/QrCode';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { Sheet } from '../components/Sheet';
import { Skeleton } from '../components/Skeleton';
import { TextField } from '../components/TextField';
import { copy } from '../copy/copy';
import { formatTokenDetail, parseUnits } from '../money/amount';
import { theme } from '../theme';
import type { VaultState } from '../vaults/controller';
import { formatCountdown } from '../vaults/format';
import type { QueueItem } from '../vaults/queue';
import { countdownSeconds } from '../vaults/status';
import type { ItemFields } from '../vaults/types';
import { ClosedItems } from './ClosedItems';
import { WatchStatusLine } from '../alerts/WatchStatusLine';
import type { WatchStatus } from '../alerts/watchStatus';

export interface VaultDashboardProps {
  state: VaultState;
  network: string;
  symbol: string;
  decimals: number;
  topUpWei: bigint;
  onRefresh: () => void;
  onQueue: (item: ItemFields) => void;
  /** Opens a withdrawal that the guardian phone approves, which leaves without the waiting time. */
  onRelease: () => void;
  /** Opens the replacement of the guardian. */
  onReplace: () => void;
  /** Opens the vault code for a guardian that has not joined yet. */
  onShowHandover: () => void;
  onExecute: (item: ItemFields) => void;
  onClearExpired: () => void;
  onTopUp: (amount: bigint) => void;
  onMarkTested: () => void;
  onCopyAddress: (address: string) => void;
  /** Whether the server is watching the vault; null or absent says nothing. */
  watchStatus?: WatchStatus | null;
  bottomClearance?: number;
}

function amountOf(item: ItemFields, decimals: number, symbol: string): string {
  return `${formatTokenDetail(item.value, decimals)} ${symbol}`;
}

export function VaultDashboard({
  state,
  network,
  symbol,
  decimals,
  topUpWei,
  onRefresh,
  onQueue,
  onRelease,
  onReplace,
  onShowHandover,
  onExecute,
  onClearExpired,
  onTopUp,
  onMarkTested,
  onCopyAddress,
  watchStatus = null,
  bottomClearance = 0,
}: VaultDashboardProps) {
  const [cancelSheet, setCancelSheet] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [started, setStarted] = useState<string | null>(null);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const { record, queue, guardianBalance, busy } = state;
  if (record === null) return null;
  const hours = record.config.cooldownSecs / 3600;
  const items = queue?.kind === 'ok' ? queue.items : [];
  const expired = items.filter((item) => item.status === 'expired');
  const { guardianGasFloor } = state;
  const guardianLow =
    guardianBalance !== null && guardianGasFloor !== null && guardianBalance < guardianGasFloor;

  const recipient = parseRecipient(to);
  const parsedAmount = parseUnits(amount, decimals);
  const stateOf = (action: string) => actionState(busy, started === action);
  const canQueue =
    recipient.kind === 'address' && parsedAmount.ok && parsedAmount.value > 0n && !busy;

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]}
      testID="vault-dashboard"
    >
      <GuardPill
        tone={record.handoverPending === true ? 'warning' : 'safe'}
        label={
          record.handoverPending === true
            ? copy.replaceGuardian.handoverPendingLabel(record.guardianLabel)
            : copy.vault.protectedLabel(hours)
        }
      />
      {record.handoverPending === true ? (
        <Banner
          variant="warning"
          title={copy.replaceGuardian.handoverPendingTitle}
          message={copy.replaceGuardian.handoverPendingBody(record.guardianLabel)}
          actionLabel={copy.replaceGuardian.showHandover}
          onAction={onShowHandover}
          testID="vault-handover-pending"
        />
      ) : null}
      <WatchStatusLine status={watchStatus} />

      {guardianLow ? (
        <Banner
          variant="warning"
          title={copy.vault.guardianLowTitle}
          message={copy.vault.guardianLowBody(`${formatTokenDetail(topUpWei, decimals)} ${symbol}`)}
          actionLabel={copy.vault.topUp}
          onAction={() => {
            onTopUp(topUpWei);
          }}
          testID="vault-guardian-low"
        />
      ) : null}
      {record.tested ? null : (
        <Banner
          variant="info"
          title={copy.vault.testTitle}
          message={copy.vault.testBody}
          actionLabel={copy.vault.testDone}
          onAction={onMarkTested}
          testID="vault-test-banner"
        />
      )}

      <View style={styles.deposit}>
        <SectionHeader title={copy.vault.depositTitle} />
        <QrCode
          value={depositCode(record.config.safe, record.config.chainId)}
          label={copy.vault.qrLabel}
        />
        <AddressText address={record.config.safe} align="center" />
        <AppText variant="footnote" color="secondary" testID="vault-deposit-note">
          {copy.vault.depositNote(network)}
        </AppText>
        <Button
          label={copy.vault.copyAddress}
          variant="secondary"
          onPress={() => {
            onCopyAddress(record.config.safe);
          }}
          testID="vault-copy"
        />
      </View>

      <Button
        label={copy.vault.withdraw}
        onPress={() => {
          setWithdrawing(true);
        }}
        state={stateOf('withdraw')}
        width="full"
        testID="vault-withdraw"
      />
      <Button
        label={copy.release.open}
        variant="secondary"
        onPress={onRelease}
        state={stateOf('release')}
        width="full"
        testID="vault-release"
      />
      <AppText variant="footnote" color="secondary">
        {copy.release.openNote}
      </AppText>
      <Button
        label={copy.replaceGuardian.open}
        variant="secondary"
        onPress={onReplace}
        state={stateOf('replace')}
        width="full"
        testID="vault-replace"
      />
      <AppText variant="footnote" color="secondary">
        {copy.replaceGuardian.openNote}
      </AppText>
      <AppText variant="footnote" color="secondary" testID="vault-guardian-lost">
        {copy.guardianMode.lostTitle}. {copy.guardianMode.lostBody}
      </AppText>

      <SectionHeader title={copy.vault.queueTitle} />
      {state.loading && queue === null ? (
        <View
          style={styles.skeletons}
          accessible
          accessibilityState={{ busy: true }}
          accessibilityLabel={copy.vault.queueLoading}
        >
          {[0, 1].map((key) => (
            <Skeleton key={key} width="100%" height={theme.size['row-min']} radius="md" />
          ))}
        </View>
      ) : null}
      {queue?.kind === 'unavailable' ? (
        <EmptyState
          icon="cloud"
          title={copy.vault.queueFailedTitle}
          body={copy.vault.queueUnavailable}
          actionLabel={copy.vault.retry}
          onAction={onRefresh}
          testID="vault-queue-unavailable"
        />
      ) : null}
      {queue?.kind === 'items-failed' ? (
        <EmptyState
          icon="warning"
          title={copy.vault.queueFailedTitle}
          body={copy.vault.queueFailedBody}
          actionLabel={copy.vault.retry}
          onAction={onRefresh}
          testID="vault-queue-failed"
        />
      ) : null}
      {queue?.kind === 'ok' && queue.serverIgnored ? (
        <Banner
          variant="info"
          title={copy.vault.serverIgnoredTitle}
          message={copy.vault.serverIgnoredBody}
          testID="vault-server-ignored"
        />
      ) : null}
      {queue?.kind === 'ok' && items.length === 0 ? (
        <EmptyState
          mood="sleep"
          title={copy.vault.queueEmptyTitle}
          body={copy.vault.queueEmptyBody}
          testID="vault-queue-empty"
        />
      ) : null}
      {items.map((item) => (
        <QueueRow
          key={item.nonce.toString()}
          item={item}
          headTimestamp={queue?.kind === 'ok' ? queue.state.headTimestamp : 0n}
          decimals={decimals}
          symbol={symbol}
          executeState={stateOf(`execute-${item.nonce.toString()}`)}
          onExecute={() => {
            setStarted(`execute-${item.nonce.toString()}`);
            onExecute(item.fields);
          }}
          onCancel={() => {
            setCancelSheet(true);
          }}
        />
      ))}
      {queue?.kind === 'ok' && queue.truncated ? (
        <AppText variant="footnote" color="secondary">
          {copy.vault.queueTruncated(items.length)}
        </AppText>
      ) : null}
      {items.length > 3 ? (
        <Button
          label={copy.vault.cancelAll(items.length)}
          variant="destructive-soft"
          onPress={() => {
            setCancelSheet(true);
          }}
          testID="vault-cancel-all"
        />
      ) : null}
      {expired.length > 0 ? (
        <Button
          label={copy.vault.clearExpired}
          variant="secondary"
          state={stateOf('clear')}
          onPress={() => {
            setStarted('clear');
            onClearExpired();
          }}
          testID="vault-clear-expired"
        />
      ) : null}
      {/* Past withdrawals go after the actions, which a long history would push off screen. */}
      {queue?.kind === 'ok' ? (
        <ClosedItems items={queue.closed} decimals={decimals} symbol={symbol} />
      ) : null}
      {queue?.kind === 'ok' && !queue.historyComplete ? (
        <Banner
          variant="info"
          title={copy.vault.historyIncompleteTitle}
          message={copy.vault.historyIncompleteBody}
          testID="vault-history-incomplete"
        />
      ) : null}

      <Sheet
        visible={cancelSheet}
        title={copy.vault.cancelSheetTitle}
        onDismiss={() => {
          setCancelSheet(false);
        }}
        actions={
          <Button
            label={copy.vault.cancelSheetOk}
            width="full"
            onPress={() => {
              setCancelSheet(false);
            }}
            testID="vault-cancel-ok"
          />
        }
        testID="vault-cancel-sheet"
      >
        <AppText variant="body">{copy.vault.cancelSheetBody}</AppText>
      </Sheet>

      <Sheet
        visible={withdrawing}
        title={copy.vault.withdrawTitle}
        onDismiss={() => {
          setWithdrawing(false);
        }}
        actions={
          <Button
            label={copy.vault.withdrawConfirm}
            width="full"
            state={canQueue ? 'default' : 'disabled'}
            onPress={() => {
              if (recipient.kind === 'address' && parsedAmount.ok) {
                setWithdrawing(false);
                setStarted('withdraw');
                onQueue({
                  to: recipient.address,
                  value: parsedAmount.value,
                  data: '0x',
                  operation: 0,
                });
              }
            }}
            testID="vault-withdraw-confirm"
          />
        }
        testID="vault-withdraw-sheet"
      >
        <View style={styles.form}>
          <TextField
            label={copy.vault.withdrawTo}
            value={to}
            onChangeText={setTo}
            autoCapitalize="none"
            autoCorrect={false}
            {...(to.trim() !== '' && recipient.kind !== 'address'
              ? { error: copy.vault.guardianInvalid }
              : {})}
            testID="vault-withdraw-to"
          />
          <TextField
            label={copy.vault.withdrawAmount(symbol)}
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            {...(amount !== '' && (!parsedAmount.ok || parsedAmount.value === 0n)
              ? { error: copy.vault.withdrawInvalidAmount }
              : {})}
            testID="vault-withdraw-amount"
          />
          <AppText variant="footnote" color="secondary">
            {copy.vault.withdrawNote(hours)}
          </AppText>
        </View>
      </Sheet>
    </ScrollView>
  );
}

interface QueueRowProps {
  item: QueueItem;
  headTimestamp: bigint;
  decimals: number;
  symbol: string;
  executeState: ButtonState;
  onExecute: () => void;
  onCancel: () => void;
}

function QueueRow({
  item,
  headTimestamp,
  decimals,
  symbol,
  executeState,
  onExecute,
  onCancel,
}: QueueRowProps) {
  const remaining = countdownSeconds(item.unlocksAt, headTimestamp);
  const subtitle =
    item.status === 'expired'
      ? copy.vault.expiredNote
      : item.status === 'ready'
        ? copy.vault.readyNow
        : copy.vault.countdown(formatCountdown(remaining));
  return (
    <View style={styles.item} testID={`vault-item-${item.nonce.toString()}`}>
      <Row
        variant="transaction"
        title={amountOf(item.fields, decimals, symbol)}
        subtitle={subtitle}
        badge={{
          label: copy.vault.status[item.status],
          variant:
            item.status === 'ready' ? 'safe' : item.status === 'expired' ? 'danger' : 'neutral',
        }}
        surface="card"
      />
      <AddressText address={item.fields.to} />
      {item.foreign ? (
        <Banner
          variant="danger"
          title={copy.vault.foreignTitle}
          message={copy.vault.foreignBody}
          testID={`vault-foreign-${item.nonce.toString()}`}
        />
      ) : (
        <AppText variant="footnote" color="secondary">
          {copy.vault.fromHere}
        </AppText>
      )}
      <View style={styles.actions}>
        {item.executable ? (
          <Button
            label={copy.vault.execute}
            size="md"
            state={executeState}
            onPress={onExecute}
            testID={`vault-execute-${item.nonce.toString()}`}
          />
        ) : null}
        {item.status === 'expired' ? null : (
          <Button
            label={copy.vault.cancel}
            size="md"
            variant="destructive-soft"
            onPress={onCancel}
            testID={`vault-cancel-${item.nonce.toString()}`}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
  },
  deposit: { alignItems: 'center', gap: theme.space['3'] },
  skeletons: { gap: theme.space['2'] },
  item: { gap: theme.space['2'] },
  actions: { flexDirection: 'row', gap: theme.space['2'] },
  form: { gap: theme.space['4'] },
});
