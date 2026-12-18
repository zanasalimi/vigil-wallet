import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { alertsCopy } from '../copy/alerts';
import { protectionCopy } from '../copy/protection';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { networkNameOf } from './networkName';
import type { ProtectionStatus } from './status';

export interface WatchLineProps {
  status: ProtectionStatus;
  /** The wallets Vigil watches, in the order of the wallet list. */
  names: readonly string[];
  nowMs: number;
  testID?: string;
}

const dots = {
  checking: theme.color.status.asleep,
  protected: theme.color.status.safe,
  limited: theme.color.status.warning,
  offline: theme.color.status.asleep,
} as const;

/** "Main and Savings", "Main, Savings and Cold": names read as a sentence. */
export function joinNames(names: readonly string[]): string {
  const last = names.at(-1);
  if (last === undefined) return '';
  if (names.length === 1) return last;
  return `${names.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * The line under the title: a dot in the level's colour and words that say it. "Watching" is said
 * for nothing but `protected`, so the line never promises more than the core has confirmed.
 */
export function WatchLine({ status, names, nowMs, testID = 'watch-line' }: WatchLineProps) {
  const first = status.level === 'limited' ? status.reasons[0] : undefined;
  const reason =
    first === undefined
      ? null
      : (protectionCopy.reason(first.reason, networkNameOf(first.chainId), null)?.title ?? null);
  const text =
    status.level === 'protected'
      ? alertsCopy.watching(
          joinNames(names),
          status.checkedAtMs === null ? null : formatUpdated(status.checkedAtMs, nowMs),
        )
      : status.level === 'limited'
        ? (reason ?? protectionCopy.pill.limited)
        : protectionCopy.pill[status.level];
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={text}
      accessibilityValue={{ text: protectionCopy.pill[status.level] }}
      style={styles.row}
    >
      <View style={[styles.dot, { backgroundColor: dots[status.level] }]} />
      <AppText variant="callout" color="secondary" style={styles.text} testID={`${testID}-text`}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  dot: { borderRadius: theme.radius.full, height: theme.space['2'], width: theme.space['2'] },
  text: { flexShrink: 1 },
});
