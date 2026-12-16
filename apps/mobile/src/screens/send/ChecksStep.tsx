import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AddressText } from '../../components/AddressText';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Disclosure } from '../../components/Disclosure';
import { Spinner } from '../../components/Spinner';
import { Enter } from '../../components/Enter';
import { GuardianMark } from '../../components/GuardianMark';
import { HoldButton } from '../../components/HoldButton';
import { Icon } from '../../components/Icon';
import { ProgressLine } from '../../components/ProgressLine';
import { RiskBadge, type RiskLevel } from '../../components/RiskBadge';
import { Row } from '../../components/Row';
import { TokenAvatar } from '../../components/TokenAvatar';
import { useSlowOp } from '../../components/useSlowOp';
import { sendCopy } from '../../copy/send';
import type { CheckOutcome } from '../../send/checks';
import type { NetworkFeeText } from '../../send/feeText';
import { reasonText } from '../../signing/reasons';
import type { ClientCaution } from '../../signing/signer';
import { theme } from '../../theme';

export type ChecksView =
  | { kind: 'scanning' }
  | { kind: 'result'; outcome: CheckOutcome }
  | { kind: 'blocked'; reason: string };

export interface ChecksSummary {
  /** The amount with its unit, such as "0.2500 ETH". */
  amount: string;
  symbol: string;
  /** Dollar value of the amount, or null when there is none. */
  fiat: string | null;
  /** The address-book or typed name, shown only because the person gave it. */
  recipientName: string | null;
  address: string;
  networkName: string;
  fee: NetworkFeeText;
  /** Everything below sits behind Details. */
  technical: {
    chainId: number;
    gasLimit: string;
    maxPrice: string;
    contract: string | null;
    data: string;
  };
  knownAddress: 'book' | 'sent' | 'new';
  plainTransfer: boolean;
}

export interface ChecksStepProps {
  view: ChecksView;
  /** How many services are being asked, for "Checking with 2 sources". */
  sources: number;
  summary: ChecksSummary;
  cautions: readonly ClientCaution[];
  /** True from the press of Sign until the native sheet has answered. */
  signing: boolean;
  /** What went wrong with signing, in plain words. */
  error: string | null;
  onSign: () => void;
  /** The scan ran out of time: treated as unavailable, never as safe. */
  onTimeout: () => void;
  onKeepWaiting: () => void;
  onCancel: () => void;
  /** Bumped by Keep waiting so the ladder starts again. */
  attempt: number;
}

function levelOf(view: ChecksView): RiskLevel {
  if (view.kind === 'blocked') return 'high';
  if (view.kind === 'result' && view.outcome === 'safe') return 'low';
  return 'caution';
}

function badgeLabel(view: ChecksView): string {
  if (view.kind === 'blocked') return sendCopy.checks.blockedTitle;
  if (view.kind === 'result' && view.outcome === 'safe') return sendCopy.checks.safe;
  return sendCopy.checks.caution;
}

type Mark = 'ok' | 'warn';

function Check({ label, value, mark }: { label: string; value: string; mark: Mark }) {
  return (
    <View style={styles.check} accessible accessibilityLabel={`${label}, ${value}`}>
      <Icon
        name={mark === 'ok' ? 'check' : 'alert'}
        size={theme.size['icon-md']}
        color={mark === 'ok' ? theme.color.status.safe : theme.color.status.warning}
      />
      <AppText variant="body" style={styles.checkLabel}>
        {label}
      </AppText>
      <AppText
        variant="subhead"
        color="secondary"
        style={mark === 'warn' ? { color: theme.color.status.warning } : undefined}
      >
        {value}
      </AppText>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <AppText variant="subhead" color="secondary">
        {label}
      </AppText>
      <AppText variant="subhead" style={styles.factValue} selectable={false}>
        {value}
      </AppText>
    </View>
  );
}

export function ChecksStep({
  view,
  sources,
  summary,
  cautions,
  signing,
  error,
  onSign,
  onTimeout,
  onKeepWaiting,
  onCancel,
  attempt,
}: ChecksStepProps) {
  const scanning = view.kind === 'scanning';
  const phase = useSlowOp({ running: scanning, timeoutMs: 15_000, attempt });
  const stuck = scanning && phase === 'stuck';
  // A finished hold stays finished, so each attempt gets a fresh control for after the sheet.
  const [attemptKey, setAttemptKey] = useState(0);

  // Fifteen seconds without an answer ends the scan; the result is "unavailable", which only
  // ever makes signing harder.
  useEffect(() => {
    if (scanning && phase === 'timeout') onTimeout();
  }, [scanning, phase, onTimeout]);

  const level = levelOf(view);
  const outcome = view.kind === 'result' ? view.outcome : null;
  const mood = scanning ? 'scan' : level === 'low' ? 'ok' : level === 'high' ? 'alarm' : 'warn';
  // Every result that can be signed is held; one the checks could not clear is held on red.
  const anyway = outcome === 'caution' || outcome === 'unavailable';
  const reasons = cautions
    .map((code) => reasonText(code)?.body)
    .filter((text): text is string => text !== undefined);

  return (
    <View style={styles.step}>
      <View style={styles.guardian}>
        <GuardianMark mood={mood} size="md" decorative />
      </View>

      {scanning ? (
        <View style={styles.scan} testID="checks-scanning">
          <Spinner size={theme.size['icon-lg']} />
          <AppText variant="callout" color="secondary">
            {stuck ? sendCopy.checks.stuck : sendCopy.checks.scanning(sources)}
          </AppText>
        </View>
      ) : (
        <Enter>
          <View style={styles.badge}>
            <RiskBadge level={level} label={badgeLabel(view)} />
          </View>
        </Enter>
      )}
      {scanning ? (
        <ProgressLine
          phase={phase}
          words={sendCopy.checks.explain}
          stuckWords={sendCopy.checks.stuck}
          actions={[
            { label: sendCopy.checks.keepWaiting, onPress: onKeepWaiting },
            { label: sendCopy.checks.cancel, onPress: onCancel },
          ]}
          testID="checks-progress"
        />
      ) : null}

      <Enter index={1}>
        <View style={styles.card} testID="checks-card">
          <Row
            variant="transaction"
            surface="card"
            title={sendCopy.checks.youSend}
            {...(summary.recipientName === null
              ? {}
              : { subtitle: sendCopy.checks.receives(summary.recipientName) })}
            leading={<TokenAvatar symbol={summary.symbol} />}
            value={`−${summary.amount}`}
            {...(summary.fiat === null ? {} : { subValue: summary.fiat })}
          />
          <View style={styles.recipient} testID="checks-recipient">
            <AppText variant="subhead" color="secondary">
              {sendCopy.checks.recipient}
            </AppText>
            <AddressText address={summary.address} />
          </View>
          <Row
            variant="setting"
            surface="card"
            title={sendCopy.checks.network}
            value={summary.networkName}
          />
          <Row
            variant="setting"
            surface="card"
            title={sendCopy.checks.fee}
            value={sendCopy.checks.feeValue(summary.fee.headline)}
          />
        </View>
      </Enter>

      {view.kind === 'result' ? (
        <Enter index={2}>
          <View testID="checks-list" accessibilityRole="list">
            <Check
              label={sendCopy.checks.checkSimulated}
              value={
                outcome === 'unavailable'
                  ? sendCopy.checks.checkSimulatedNo
                  : sendCopy.checks.checkSimulatedOk
              }
              mark={outcome === 'unavailable' ? 'warn' : 'ok'}
            />
            <Check
              label={sendCopy.checks.checkAddress}
              value={
                summary.knownAddress === 'book'
                  ? sendCopy.checks.checkAddressBook
                  : summary.knownAddress === 'sent'
                    ? sendCopy.checks.checkAddressKnown
                    : sendCopy.checks.checkAddressNew
              }
              mark={summary.knownAddress === 'new' ? 'warn' : 'ok'}
            />
            <Check
              label={sendCopy.checks.checkTransfer}
              value={
                summary.plainTransfer
                  ? sendCopy.checks.checkTransferPlain
                  : sendCopy.checks.checkTransferContract
              }
              mark={summary.plainTransfer ? 'ok' : 'warn'}
            />
          </View>
        </Enter>
      ) : null}

      {outcome === 'unavailable' ? (
        <Banner
          variant="warning"
          title={sendCopy.checks.unavailableTitle}
          message={sendCopy.checks.unavailableBody}
          testID="checks-unavailable"
        />
      ) : null}

      {outcome === 'caution' && reasons.length > 0 ? (
        <View
          accessibilityRole="list"
          accessibilityLabel={sendCopy.checks.reasons}
          testID="checks-reasons"
        >
          {reasons.map((text) => (
            <AppText key={text} variant="callout" color="secondary" style={styles.reason}>
              {text}
            </AppText>
          ))}
        </View>
      ) : null}

      {view.kind === 'blocked' ? (
        <View style={styles.blocked} testID="checks-blocked">
          <Banner variant="danger" title={sendCopy.checks.blockedTitle} message={view.reason} />
          <AppText variant="headline">{sendCopy.checks.whatToDo}</AppText>
          <AppText variant="body" color="secondary">
            {sendCopy.checks.blockedAdvice}
          </AppText>
        </View>
      ) : null}

      {view.kind === 'blocked' ? null : (
        <Disclosure label={sendCopy.checks.details}>
          <Fact
            label={sendCopy.checks.network}
            value={`${summary.networkName} · ${String(summary.technical.chainId)}`}
          />
          <Fact label={sendCopy.checks.fee} value={summary.fee.exact} />
          <Fact label={sendCopy.checks.gasLimit} value={summary.technical.gasLimit} />
          <Fact label={sendCopy.checks.maxPrice} value={summary.technical.maxPrice} />
          {summary.technical.contract === null ? null : (
            <Fact label={sendCopy.checks.contract} value={summary.technical.contract} />
          )}
          <Fact label={sendCopy.checks.data} value={summary.technical.data} />
        </Disclosure>
      )}

      {error === null ? null : (
        <Banner
          variant="danger"
          title={error}
          message={sendCopy.checks.nothingSent}
          testID="checks-error"
        />
      )}

      {view.kind === 'blocked' || scanning ? null : (
        <HoldButton
          key={attemptKey}
          verb="sign"
          label={anyway ? sendCopy.checks.holdAnyway : sendCopy.checks.holdToSign}
          variant={anyway ? 'destructive' : 'primary'}
          state={signing ? 'loading' : 'default'}
          onConfirm={() => {
            setAttemptKey((key) => key + 1);
            onSign();
          }}
          testID="checks-hold"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  step: { gap: theme.space['3'] },
  guardian: { alignItems: 'center', paddingTop: theme.space['1.5'] },
  scan: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2.5'],
    justifyContent: 'center',
  },
  badge: { alignItems: 'center' },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['1.5'],
  },
  recipient: { gap: theme.space['1'], paddingVertical: theme.space['2'] },
  check: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['touch-min-ios'],
  },
  checkLabel: { flex: 1 },
  reason: { paddingVertical: theme.space['1'] },
  blocked: { gap: theme.space['2'] },
  fact: {
    flexDirection: 'row',
    gap: theme.space['3'],
    justifyContent: 'space-between',
    paddingVertical: theme.space['2'],
  },
  factValue: { flexShrink: 1, textAlign: 'right' },
});
