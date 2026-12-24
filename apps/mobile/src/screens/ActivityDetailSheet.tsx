import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { TxIcon } from '../components/TxIcon';
import { chainById } from '../chains/chains';
import { explorerTxUrl } from '../chains/explorer';
import { activityCopy } from '../copy/activity';
import { isApproval, type HistoryEntry } from '../history/build';
import { counterpartyLabel, entryTitle } from '../history/rows';
import { formatTokenDetail, minus } from '../money/amount';
import { withSystemUi } from '../shell/systemUi';
import { theme } from '../theme';
import { dayLabel, formatClock } from '../time/time';
import { useWallet } from '../wallet/context';
import { feeText, statusText, txStatus } from './ActivityList';

export interface ActivityDetailSheetProps {
  entry: HistoryEntry | null;
  /** The dollar value shown next to the amount, when there is a price to trust. */
  fiat: string | null;
  nowMs: number;
  onDismiss: () => void;
}

const statusTone = {
  confirmed: theme.color.status.safe,
  failed: theme.color.status.danger,
  pending: theme.color.status.warning,
  replaced: theme.color.text.secondary,
  cancelled: theme.color.text.secondary,
  'not-sent': theme.color.text.secondary,
} as const;

// A block number is a bigint, so it is grouped by hand: Hermes may have no locale data.
function groupDigits(value: bigint): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** The full record of one entry: what it was, whether it landed, and a way to look it up outside the app. */
export function ActivityDetailSheet({ entry, fiat, nowMs, onDismiss }: ActivityDetailSheetProps) {
  const wallet = useWallet();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setCopied(false);
  }, [entry]);

  const hasHash = entry !== null && entry.event?.hash !== null;
  const link = entry === null || !hasHash ? null : explorerTxUrl(entry.chainId, entry.hash);
  return (
    <Sheet visible={entry !== null} title={activityCopy.detailsHeading} onDismiss={onDismiss}>
      {entry === null ? null : (
        <View style={styles.body}>
          <View style={styles.head}>
            <TxIcon
              direction={
                entry.event !== undefined
                  ? 'approval'
                  : isApproval(entry)
                    ? 'revoke'
                    : entry.direction
              }
              status={entry.event?.outcome === 'blocked' ? 'failed' : txStatus[entry.status]}
              size="lg"
              testID="detail-icon"
            />
            <AppText variant="title-1" style={styles.amount}>
              {isApproval(entry)
                ? entry.symbol
                : `${entry.direction === 'sent' ? minus : '+'}${formatTokenDetail(entry.amount, entry.decimals)} ${entry.symbol}`}
            </AppText>
            <AppText color="secondary">{entryTitle(entry)}</AppText>
          </View>
          <View style={styles.card}>
            <Line label={activityCopy.detail.status}>
              <AppText variant="row-title" style={{ color: statusTone[entry.status] }}>
                {statusText[entry.status]}
              </AppText>
              <AppText variant="subhead" color="secondary">
                {`${dayLabel(entry.atMs, nowMs)}, ${formatClock(entry.atMs)}`}
              </AppText>
            </Line>
            {isApproval(entry) ? (
              <Line label={activityCopy.detail.value}>
                <AppText variant="row-title">{counterpartyLabel(entry)}</AppText>
              </Line>
            ) : (
              <Line label={activityCopy.detail.value}>
                <AppText variant="row-title">
                  {fiat ?? `${formatTokenDetail(entry.amount, entry.decimals)} ${entry.symbol}`}
                </AppText>
              </Line>
            )}
            <Line label={activityCopy.detail.network}>
              <AppText variant="row-title">
                {entry.blockNumber === null
                  ? chainById(entry.chainId).name
                  : activityCopy.detail.block(
                      chainById(entry.chainId).name,
                      groupDigits(entry.blockNumber),
                    )}
              </AppText>
            </Line>
            {entry.feePaid === null ? null : (
              <Line label={activityCopy.detail.fee}>
                <AppText variant="row-title">{feeText(entry)}</AppText>
              </Line>
            )}
          </View>
          <View style={styles.buttons}>
            {hasHash ? (
              <Button
                variant="secondary"
                size="md"
                width="fill"
                icon={
                  <Icon name="copy" size={theme.size['icon-sm']} color={theme.color.text.primary} />
                }
                label={copied ? activityCopy.detail.hashCopied : activityCopy.detail.copyHash}
                onPress={() => {
                  void wallet.platform.copyText(entry.hash).then(() => {
                    setCopied(true);
                  });
                }}
                testID="detail-copy-hash"
              />
            ) : null}
            {link === null ? null : (
              <Button
                variant="secondary"
                size="md"
                width="fill"
                icon={
                  <Icon
                    name="globe"
                    size={theme.size['icon-sm']}
                    color={theme.color.text.primary}
                  />
                }
                label={activityCopy.detail.explorer}
                onPress={() => {
                  void withSystemUi(() => Linking.openURL(link));
                }}
                testID="detail-explorer"
              />
            )}
          </View>
        </View>
      )}
    </Sheet>
  );
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.line}>
      <AppText variant="row-title">{label}</AppText>
      <View style={styles.end}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['4'] },
  head: { alignItems: 'center', gap: theme.space['1.5'], paddingTop: theme.space['1.5'] },
  amount: { marginTop: theme.space['2'] },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    paddingHorizontal: theme.space['4'],
  },
  line: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    justifyContent: 'space-between',
    minHeight: theme.size['row-min'],
    paddingVertical: theme.space['2'],
  },
  end: { alignItems: 'flex-end', flexShrink: 1 },
  buttons: { flexDirection: 'row', gap: theme.space['2'] },
});
