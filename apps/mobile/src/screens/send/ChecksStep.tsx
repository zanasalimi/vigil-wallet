import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AddressText } from '../../components/AddressText';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Disclosure } from '../../components/Disclosure';
import { CheckLine, type CheckMark as Mark } from '../../components/CheckLine';
import { Spinner } from '../../components/Spinner';
import { GuardianMark } from '../../components/GuardianMark';
import { HoldButton } from '../../components/HoldButton';
import { haptic } from '../../components/haptics';
import { Icon, type IconName } from '../../components/Icon';
import { Identicon } from '../../components/Identicon';
import { ProgressLine } from '../../components/ProgressLine';
import type { RiskLevel } from '../../components/RiskBadge';
import { Row } from '../../components/Row';
import { identiconSizes, tokenLogoSizeSmall } from '../../components/metrics';
import { TokenAvatar } from '../../components/TokenAvatar';
import { useReducedMotion } from '../../components/useReducedMotion';
import { useSlowOp } from '../../components/useSlowOp';
import { sendCopy } from '../../copy/send';
import type { CheckOutcome } from '../../send/checks';
import type { NetworkFeeText } from '../../send/feeText';
import { reasonText } from '../../signing/reasons';
import type { ClientCaution } from '../../signing/signer';
import { theme } from '../../theme';
import { avatarLogos, networkLogoOf } from '../../tokens/logos';
import { useRevealedChecks } from './useRevealedChecks';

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
  /** The wallet the money leaves from, shown as the kit's first row. */
  from: { name: string; address: string };
  networkName: string;
  fee: NetworkFeeText;
  /** Everything below sits behind Details. */
  technical: {
    chainId: number;
    /** Read from the chain by the prepare step, never from app state. */
    nonce: number;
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

function RowMark({ icon }: { icon: IconName }) {
  return (
    <View
      style={styles.gas}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name={icon} size={theme.size['icon-sm']} color={theme.color.text.primary} />
    </View>
  );
}

// Block times of the networks Vigil supports; the kit words the arrival as a rough figure.
const slowChains: ReadonlySet<number> = new Set([1, 11155111]);
const arrivalSeconds = (chainId: number): number => (slowChains.has(chainId) ? 12 : 2);

const sideBySideAmountLength = 14;

const shorten = (address: string): string => `${address.slice(0, 6)}\u2026${address.slice(-4)}`;

/** An address is too long for a side-by-side row: it gets its own block, in groups with the ends bold. */
function AddressFact({
  label,
  address,
  testID,
}: {
  label: string;
  address: string;
  testID: string;
}) {
  return (
    <View style={styles.addressFact}>
      <AppText variant="subhead" color="secondary">
        {label}
      </AppText>
      <AddressText address={address} edges testID={testID} />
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

  const reduced = useReducedMotion();
  const networkLogo = networkLogoOf(summary.technical.chainId);
  const level = levelOf(view);
  const outcome = view.kind === 'result' ? view.outcome : null;
  const mood = scanning ? 'scan' : level === 'low' ? 'ok' : level === 'high' ? 'alarm' : 'warn';
  // Every result that can be signed is held; one the checks could not clear is held on red.
  const anyway = outcome === 'caution' || outcome === 'unavailable';
  const marks: readonly Mark[] = [
    outcome === 'unavailable' ? 'warn' : 'ok',
    summary.knownAddress === 'new' ? 'warn' : 'ok',
    summary.plainTransfer ? 'ok' : 'warn',
  ];
  const landed = useRevealedChecks({
    resolved: view.kind === 'result',
    total: marks.length,
    reduced,
  });
  const hapticFor = useRef(0);
  useEffect(() => {
    if (landed > hapticFor.current) haptic(marks[landed - 1] === 'ok' ? 'selection' : 'warning');
    hapticFor.current = landed;
  }, [landed, marks]);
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
      ) : null}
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

      {outcome === 'unavailable' ? (
        <Banner
          variant="warning"
          title={sendCopy.checks.unavailableTitle}
          message={sendCopy.checks.unavailableBody}
          testID="checks-unavailable"
        />
      ) : null}

      {/* Drawn at once, as the kit does: the checks run beside the rows, not before them. */}
      <View style={styles.card} testID="checks-card">
        <Row
          variant="transaction"
          dense
          oneLine
          title={sendCopy.checks.from}
          subtitle={`${summary.from.name} \u00b7 ${shorten(summary.from.address)}`}
          leading={<Identicon address={summary.from.address} size={identiconSizes.menu} />}
        />
        <Row
          variant="transaction"
          dense
          // Eighteen decimals do not fit beside the label; they wrap under it instead of crushing it.
          oneLine={summary.amount.length <= sideBySideAmountLength}
          title={sendCopy.checks.youSend}
          subtitle={sendCopy.checks.to(summary.recipientName, shorten(summary.address))}
          leading={
            <TokenAvatar
              size="sm"
              symbol={summary.symbol}
              {...avatarLogos(
                summary.technical.chainId,
                summary.technical.contract,
                summary.symbol,
              )}
            />
          }
          value={`−${summary.amount}`}
          {...(summary.fiat === null ? {} : { subValue: summary.fiat })}
        />
        <Row
          variant="transaction"
          dense
          oneLine
          title={sendCopy.checks.network}
          subtitle={sendCopy.checks.arrives(arrivalSeconds(summary.technical.chainId))}
          leading={
            <TokenAvatar
              size="sm"
              symbol={summary.networkName}
              {...(networkLogo === undefined ? {} : { logo: networkLogo })}
            />
          }
          value={summary.networkName}
        />
        <Row
          variant="transaction"
          dense
          oneLine
          title={sendCopy.checks.fee}
          subtitle={sendCopy.checks.feePaidTo(summary.networkName)}
          leading={<RowMark icon="gas" />}
          value={sendCopy.checks.feeValue(summary.fee.row)}
          subValue={summary.fee.rowDetail}
        />
      </View>

      {view.kind === 'blocked' ? null : (
        <View testID="checks-details" style={styles.details}>
          <Disclosure label={sendCopy.checks.details}>
            <Fact label={sendCopy.checks.gasLimit} value={summary.technical.gasLimit} />
            <Fact label={sendCopy.checks.maxPrice} value={summary.technical.maxPrice} />
            <Fact
              label={sendCopy.checks.nonce}
              value={sendCopy.checks.nonceValue(summary.technical.nonce)}
            />
            <Fact label={sendCopy.checks.chainId} value={String(summary.technical.chainId)} />
            <AddressFact
              label={sendCopy.checks.recipient}
              address={summary.address}
              testID="checks-recipient-address"
            />
            {summary.technical.contract === null ? null : (
              <AddressFact
                label={sendCopy.checks.contract}
                address={summary.technical.contract}
                testID="checks-contract-address"
              />
            )}
            <Disclosure label={sendCopy.checks.technicalData} testID="checks-technical-data">
              <AppText variant="footnote" color="secondary" style={styles.hex} selectable={false}>
                {summary.technical.data}
              </AppText>
            </Disclosure>
          </Disclosure>
        </View>
      )}

      {view.kind === 'blocked' ? null : (
        <View testID="checks-list" accessibilityRole="list">
          <CheckLine
            label={sendCopy.checks.checkSimulated}
            value={
              outcome === 'unavailable'
                ? sendCopy.checks.checkSimulatedNo
                : sendCopy.checks.checkSimulatedOk(summary.symbol)
            }
            mark={marks[0] ?? 'ok'}
            resolved={!scanning}
            pendingLabel={sendCopy.checks.checking}
            landed={landed > 0}
          />
          <CheckLine
            label={sendCopy.checks.checkAddress}
            value={
              summary.knownAddress === 'book'
                ? sendCopy.checks.checkAddressBook
                : summary.knownAddress === 'sent'
                  ? sendCopy.checks.checkAddressKnown
                  : sendCopy.checks.checkAddressNew
            }
            mark={marks[1] ?? 'ok'}
            resolved={!scanning}
            pendingLabel={sendCopy.checks.checking}
            landed={landed > 1}
          />
          <CheckLine
            label={
              summary.plainTransfer
                ? sendCopy.checks.checkTransfer
                : sendCopy.checks.checkTransferCalls
            }
            value={
              summary.plainTransfer
                ? sendCopy.checks.checkTransferPlain
                : sendCopy.checks.checkTransferContract
            }
            mark={marks[2] ?? 'ok'}
            resolved={!scanning}
            pendingLabel={sendCopy.checks.checking}
            landed={landed > 2}
          />
        </View>
      )}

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
          <Banner
            variant="danger"
            icon="blocked"
            title={sendCopy.checks.blockedTitle}
            message={view.reason}
          />
        </View>
      ) : null}

      {error === null ? null : (
        <Banner
          variant="danger"
          title={error}
          message={sendCopy.checks.nothingSent}
          testID="checks-error"
        />
      )}

      {view.kind === 'blocked' ? null : (
        <HoldButton
          key={attemptKey}
          verb="sign"
          label={anyway ? sendCopy.checks.holdAnyway : sendCopy.checks.holdToSign}
          variant={anyway ? 'destructive' : 'primary'}
          state={scanning ? 'disabled' : signing ? 'loading' : 'default'}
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
  // A little room below the mark so the warn mood's eyes are never cut by the next row.
  guardian: {
    alignItems: 'center',
    paddingBottom: theme.space['1'],
    paddingTop: theme.space['1.5'],
  },
  scan: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2.5'],
    justifyContent: 'center',
  },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['1.5'],
  },
  gas: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    height: tokenLogoSizeSmall,
    justifyContent: 'center',
    width: tokenLogoSizeSmall,
  },
  // The kit sets the toggle straight under the card, so the step's own gap is taken back.
  details: { marginTop: -theme.space['3'] },
  reason: { paddingVertical: theme.space['1'] },
  blocked: { gap: theme.space['2'] },
  fact: {
    flexDirection: 'row',
    gap: theme.space['3'],
    justifyContent: 'space-between',
    paddingVertical: theme.space['2'],
  },
  factValue: { flexShrink: 1, textAlign: 'right' },
  addressFact: { gap: theme.space['1'], paddingVertical: theme.space['2'] },
  hex: { fontVariant: ['tabular-nums'] },
});
