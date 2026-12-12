import { useState } from 'react';
import { getAddress } from 'viem';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { actionState, Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { QrCode } from '../components/QrCode';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { Sheet } from '../components/Sheet';
import { Skeleton } from '../components/Skeleton';
import { Toast } from '../components/Toast';
import { WatchStatusLine } from '../alerts/WatchStatusLine';
import type { WatchStatus } from '../alerts/watchStatus';
import { copy } from '../copy/copy';
import { formatTokenDetail } from '../money/amount';
import { ClosedItems } from '../screens/ClosedItems';
import { Screen } from '../screens/Screen';
import { theme } from '../theme';
import { encodeDescriptor } from '../vaults/descriptor';
import { formatCountdown } from '../vaults/format';
import type { QueueItem } from '../vaults/queue';
import { countdownSeconds } from '../vaults/status';
import type { GuardianState, StopTarget } from './controller';
import { guardianNoticeIsPersistent, guardianNoticeText } from './notice';

export interface GuardianViewProps {
  state: GuardianState;
  symbol: string;
  decimals: number;
  onPair: () => void;
  /** Opens the screen that scans a withdrawal request from the main phone. */
  onRelease: () => void;
  onRefresh: () => void;
  onStop: (target: StopTarget) => void;
  onDismissNotice: () => void;
  /** Drops the vault from this phone after the signer's own confirmation; the chain is unchanged. */
  onForget: () => void;
  /** Opens the screen that scans the vault code from the main phone, for a phone restored from its words. */
  onRestore: () => void;
  onLock: () => void;
  /** Whether the server is watching the paired vault; null or absent says nothing. */
  watchStatus?: WatchStatus | null;
  bottomInset?: number;
}

const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** The guardian phone's one screen: what is waiting in the vault, and the means to stop it. */
export function GuardianView(props: GuardianViewProps) {
  const { state, symbol, decimals } = props;
  const [openNonce, setOpenNonce] = useState<bigint | null>(null);
  const [stopping, setStopping] = useState<'one' | 'all' | null>(null);
  const [wasBusy, setWasBusy] = useState(state.busy);
  // The detail stays open while its stop runs, then closes once the chain has answered.
  if (wasBusy !== state.busy) {
    setWasBusy(state.busy);
    if (!state.busy && stopping !== null) {
      if (stopping === 'one') setOpenNonce(null);
      setStopping(null);
    }
  }
  const text = copy.guardianMode;
  const items = state.queue?.kind === 'ok' ? state.queue.items : [];
  const closed = state.queue?.kind === 'ok' ? state.queue.closed : [];
  const headTimestamp = state.queue?.kind === 'ok' ? state.queue.state.headTimestamp : 0n;
  const txNonce = state.queue?.kind === 'ok' ? state.queue.state.txNonce : 0n;
  const open = items.find((entry) => entry.nonce === openNonce) ?? null;
  const amountOf = (item: QueueItem): string =>
    `${formatTokenDetail(item.fields.value, decimals)} ${symbol}`;

  const body = (() => {
    const { stage } = state;
    if (stage.kind === 'not-paired') {
      return (
        <View style={styles.content}>
          <EmptyState
            mood="idle"
            title={text.notPairedTitle}
            body={text.notPairedBody}
            actionLabel={text.pair}
            onAction={props.onPair}
            testID="guardian-not-paired"
          />
          <Button
            label={text.restoreAction}
            variant="secondary"
            width="full"
            onPress={props.onRestore}
            testID="guardian-restore"
          />
        </View>
      );
    }
    if (stage.kind === 'replaced') {
      return (
        <EmptyState
          icon="check"
          title={text.replacedTitle}
          body={text.replacedBody}
          actionLabel={text.replacedAction}
          onAction={props.onForget}
          testID="guardian-replaced"
        />
      );
    }
    if (stage.kind === 'mismatch') {
      return (
        <EmptyState
          icon="warning"
          title={text.mismatchTitle}
          body={text.mismatchBody}
          testID="guardian-mismatch"
        />
      );
    }
    if (stage.kind === 'waiting') {
      return state.loading ? (
        <Loading />
      ) : (
        <EmptyState
          mood="scan"
          title={state.offline ? text.offlineTitle : text.waitingTitle}
          body={state.offline ? text.waitingOffline : text.waitingBody}
          actionLabel={copy.common.retry}
          onAction={props.onRefresh}
          testID="guardian-waiting"
        />
      );
    }
    if (state.queue === null) return <Loading />;
    if (state.queue.kind !== 'ok') {
      return (
        <EmptyState
          icon="warning"
          title={state.queue.kind === 'unavailable' ? text.offlineTitle : text.queueFailedTitle}
          body={state.queue.kind === 'unavailable' ? text.offlineBody : text.queueFailedBody}
          actionLabel={copy.common.retry}
          onAction={props.onRefresh}
          testID="guardian-queue-failed"
        />
      );
    }
    return (
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: props.bottomInset ?? 0 }]}
        testID="guardian-queue"
      >
        <Row
          variant="setting"
          title={text.pairedHeadline(state.peerLabel ?? '')}
          subtitle={text.pairedBody}
          surface="card"
        />
        <WatchStatusLine status={props.watchStatus ?? null} />
        {state.record === null ? null : (
          <View style={styles.code}>
            <SectionHeader title={text.codeTitle} />
            <AppText variant="footnote" color="secondary">
              {text.codeBody}
            </AppText>
            <QrCode
              value={encodeDescriptor({
                chainId: state.record.config.chainId,
                safe: getAddress(state.record.config.safe),
              })}
              label={text.codeLabel}
              testID="guardian-vault-code"
            />
          </View>
        )}
        {state.gas.kind === 'none' ? (
          <Banner
            variant="danger"
            title={text.noGasTitle}
            message={text.noGasBody}
            testID="guardian-no-gas"
          />
        ) : state.gas.kind === 'low' ? (
          <Banner
            variant="warning"
            title={text.lowGasTitle}
            message={text.lowGasBody(state.gas.stops)}
            testID="guardian-low-gas"
          />
        ) : null}
        <SectionHeader title={text.queueTitle} />
        {items.length === 0 ? (
          <EmptyState
            mood="idle"
            title={text.emptyTitle}
            body={text.emptyBody}
            testID="guardian-empty"
          />
        ) : (
          items.map((item) => {
            const remaining = countdownSeconds(item.unlocksAt, headTimestamp);
            return (
              <Row
                key={item.nonce.toString()}
                variant="transaction"
                title={text.requestTitle}
                subtitle={
                  item.status === 'ready'
                    ? text.readyBody(amountOf(item), short(item.fields.to))
                    : text.requestBody(
                        amountOf(item),
                        short(item.fields.to),
                        formatCountdown(remaining),
                      )
                }
                badge={{
                  label: copy.vault.status[item.status],
                  variant:
                    item.status === 'ready'
                      ? 'safe'
                      : item.status === 'expired'
                        ? 'danger'
                        : 'neutral',
                }}
                surface="card"
                onPress={() => {
                  setOpenNonce(item.nonce);
                }}
                testID={`guardian-item-${item.nonce.toString()}`}
              />
            );
          })
        )}
        {items.length > 1 ? (
          <Button
            label={text.stopAllCount(items.length)}
            variant="destructive-soft"
            state={actionState(state.busy, stopping === 'all')}
            onPress={() => {
              setStopping('all');
              props.onStop({ kind: 'all' });
            }}
            testID="guardian-stop-all"
          />
        ) : null}
        <Button
          label={copy.release.guardianTitle}
          variant="secondary"
          width="full"
          onPress={props.onRelease}
          testID="guardian-release"
        />
        <AppText variant="footnote" color="secondary">
          {text.noSend}
        </AppText>
        {/* Past withdrawals go after the actions, which a long history would push off screen. */}
        <ClosedItems items={closed} decimals={decimals} symbol={symbol} />
        <Button
          label={text.forgetAction}
          variant="ghost"
          width="full"
          onPress={props.onForget}
          testID="guardian-forget"
        />
      </ScrollView>
    );
  })();

  return (
    <Screen
      title={text.badge}
      trailing={
        <Button
          label={text.lock}
          size="sm"
          variant="ghost"
          onPress={props.onLock}
          testID="guardian-lock"
        />
      }
    >
      {state.notice !== null && guardianNoticeIsPersistent(state.notice) ? (
        <View style={styles.notice}>
          <Banner
            variant="warning"
            title={text.noticeTitle}
            message={guardianNoticeText(state.notice, { symbol, decimals })}
            onDismiss={props.onDismissNotice}
            testID="guardian-notice"
          />
        </View>
      ) : null}
      {body}
      <Sheet
        visible={open !== null}
        title={text.detailTitle}
        onDismiss={() => {
          setOpenNonce(null);
        }}
        actions={
          open === null || open.status === 'expired' ? null : (
            <>
              <Button
                label={text.stopOne}
                variant="destructive"
                state={actionState(state.busy, stopping === 'one')}
                onPress={() => {
                  setStopping('one');
                  props.onStop({ kind: 'item', nonce: open.nonce });
                }}
                testID="guardian-stop-one"
              />
              <AppText variant="footnote" color="secondary">
                {text.stopConfirmNote}
              </AppText>
            </>
          )
        }
        testID="guardian-detail"
      >
        {open === null ? null : (
          <View style={styles.detail}>
            <Field label={text.detailAmount} value={amountOf(open)} />
            <View style={styles.field}>
              <AppText variant="footnote" color="secondary">
                {text.detailTo}
              </AppText>
              <AddressText address={open.fields.to} />
            </View>
            <View style={styles.field}>
              <AppText variant="footnote" color="secondary">
                {text.detailVault}
              </AppText>
              <AddressText address={state.record?.config.safe ?? open.fields.to} />
            </View>
            <Field
              label={text.detailData}
              value={open.fields.data === '0x' ? text.detailDataNone : open.fields.data}
            />
            <Field
              label={text.detailDelay}
              value={
                open.status === 'ready'
                  ? copy.vault.readyNow
                  : formatCountdown(countdownSeconds(open.unlocksAt, headTimestamp))
              }
            />
            <Field
              label={text.detailQueued}
              value={open.foreign ? text.detailQueuedUnknown : (state.peerLabel ?? '')}
            />
            {open.nonce > txNonce ? (
              <AppText variant="footnote" color="secondary">
                {text.earlier(Number(open.nonce - txNonce))}
              </AppText>
            ) : null}
          </View>
        )}
      </Sheet>
      <Toast
        visible={state.notice !== null && !guardianNoticeIsPersistent(state.notice)}
        message={
          state.notice === null || guardianNoticeIsPersistent(state.notice)
            ? ''
            : guardianNoticeText(state.notice, { symbol, decimals })
        }
        onDismiss={props.onDismissNotice}
      />
    </Screen>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <AppText variant="footnote" color="secondary">
        {label}
      </AppText>
      <AppText variant="body">{value}</AppText>
    </View>
  );
}

function Loading() {
  return (
    <View
      style={styles.content}
      accessible
      accessibilityState={{ busy: true }}
      accessibilityLabel={copy.guardianMode.loading}
      testID="guardian-loading"
    >
      <Skeleton width="100%" height={theme.size['row-min']} radius="md" />
      <Skeleton width="100%" height={theme.size['row-min']} radius="md" />
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { paddingBottom: theme.space['3'], paddingHorizontal: theme.space['screen-gutter'] },
  content: { gap: theme.space['4'], paddingHorizontal: theme.space['screen-gutter'] },
  code: { gap: theme.space['2'] },
  detail: { gap: theme.space['4'] },
  field: { gap: theme.space['1'] },
});
