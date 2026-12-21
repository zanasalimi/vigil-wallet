import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { isAddress } from 'viem';

import { assetSheetCopy } from '../copy/assetSheet';
import { avatarLogos } from '../tokens/logos';
import { theme } from '../theme';
import { Announce } from './Announce';
import { AppText } from './AppText';
import { Banner } from './Banner';
import { Chip } from './Chip';
import { EmptyState } from './EmptyState';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { ProgressLine } from './ProgressLine';
import { SectionHeader } from './SectionHeader';
import { Sheet } from './Sheet';
import { Skeleton } from './Skeleton';
import { TextField } from './TextField';
import { TokenAvatar } from './TokenAvatar';
import { useSlowOp } from './useSlowOp';
import {
  filterRows,
  groupRows,
  otherNetworkMatches,
  type SheetNetwork,
  type SheetRow,
  type SheetSection,
} from './assetSearch';

export const searchDebounceMs = 120;
const skeletonRows = 5;

export type AssetSheetStatus = 'ready' | 'loading' | 'error';

export interface AssetSheetProps {
  visible: boolean;
  mode: 'receive' | 'send';
  rows: readonly SheetRow[];
  sections: readonly SheetSection[];
  networks: readonly SheetNetwork[];
  selectedId: string | null;
  /** The network chip that starts selected; null for All. */
  initialNetworkId: number | null;
  /** Balances are still loading, or could not be read. Only Send has balances. */
  status?: AssetSheetStatus;
  /** The balances shown are the last saved ones. */
  offline?: boolean;
  onSelect: (id: string) => void;
  onDismiss: () => void;
  onRetry?: () => void;
  /** Offered when a Send has nothing to send anywhere. */
  onReceive?: () => void;
  testID?: string;
}

/** A coin named after its network, such as "Base Sepolia Ether", would say the network twice. */
export function rowSubtitle(name: string, chainName: string): string {
  return name.toLowerCase().includes(chainName.toLowerCase()) ? name : `${name} · ${chainName}`;
}

// Android can measure a short phrase a pixel narrower than it lays out and wrap it, hiding the last word.
// Joining the words with no-break spaces leaves nowhere to wrap.
function unbreakable(words: string): string {
  return words.replace(/ /g, '\u00a0');
}

function rowBalance(row: SheetRow): string | null {
  return row.balance === undefined ? null : row.balance.text;
}

function AssetRow({
  row,
  selected,
  onPress,
}: {
  row: SheetRow;
  selected: boolean;
  onPress: () => void;
}) {
  const balance = rowBalance(row);
  const unavailable = row.unavailable !== undefined;
  return (
    <Pressable
      testID={`asset-row-${row.id}`}
      accessibilityRole="button"
      accessibilityLabel={assetSheetCopy.rowLabel(row.name, row.symbol, row.chainName, balance)}
      accessibilityHint={row.unavailable}
      accessibilityState={{ selected, disabled: unavailable }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        pressed ? styles.pressed : null,
        unavailable ? styles.dimmed : null,
      ]}
    >
      <TokenAvatar
        symbol={row.symbol}
        size="md"
        surface="card"
        {...avatarLogos(row.chainId, row.address, row.symbol)}
      />
      <View style={styles.text}>
        <View style={styles.titleLine}>
          <AppText variant="headline" numberOfLines={1} style={styles.symbol}>
            {row.symbol}
          </AppText>
          {selected ? (
            <Icon name="check" size={theme.size['icon-sm']} color={theme.color.text.primary} />
          ) : null}
        </View>
        <AppText variant="footnote" color="secondary" numberOfLines={1}>
          {rowSubtitle(row.name, row.chainName)}
        </AppText>
        {row.unverified === true ? (
          <AppText variant="footnote" weight="600" style={styles.unverified}>
            {assetSheetCopy.notVerified}
          </AppText>
        ) : null}
      </View>
      {row.unavailable === undefined ? null : (
        // Beside the name, where the balance would be, so a row with none is no taller than the rest.
        <View style={styles.reason}>
          <AppText variant="footnote" color="tertiary" style={styles.words}>
            {unbreakable(row.unavailable)}
          </AppText>
        </View>
      )}
      {row.unavailable !== undefined || row.balance === undefined ? null : (
        <View style={styles.trailing}>
          <AppText variant="callout" weight="600" style={styles.figure}>
            {row.balance.text}
          </AppText>
          {row.balance.fiat === null ? null : (
            <AppText variant="footnote" color="secondary" style={styles.figure}>
              {row.balance.fiat}
            </AppText>
          )}
        </View>
      )}
    </Pressable>
  );
}

/** The drawer that picks an asset and a network for Receive and Send. */
export function AssetSheet({
  visible,
  mode,
  rows,
  sections,
  networks,
  selectedId,
  initialNetworkId,
  status = 'ready',
  offline = false,
  onSelect,
  onDismiss,
  onRetry,
  onReceive,
  testID = 'asset-sheet',
}: AssetSheetProps) {
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [network, setNetwork] = useState<number | null>(initialNetworkId);
  const [notice, setNotice] = useState<string | null>(null);
  const loading = status === 'loading';
  const phase = useSlowOp({ running: visible && loading });

  // Each opening starts from the caller's network and an empty search.
  useEffect(() => {
    if (!visible) return;
    setTyped('');
    setQuery('');
    setNotice(null);
    setNetwork(initialNetworkId);
  }, [visible, initialNetworkId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(typed);
    }, searchDebounceMs);
    return () => {
      clearTimeout(timer);
    };
  }, [typed]);

  const shown = useMemo(() => filterRows(rows, query, network), [rows, query, network]);
  const groups = useMemo(() => groupRows(shown, sections), [shown, sections]);
  const elsewhere = useMemo(
    () => otherNetworkMatches(rows, query, network),
    [rows, query, network],
  );
  const nothingToSend =
    mode === 'send' && status === 'ready' && rows.every((row) => row.unavailable !== undefined);
  const title = mode === 'send' ? assetSheetCopy.sendTitle : assetSheetCopy.receiveTitle;

  const pick = (row: SheetRow) => {
    if (row.unavailable !== undefined) {
      setNotice(assetSheetCopy.noneNotice(row.symbol, row.chainName));
      return;
    }
    haptic('selection');
    onSelect(row.id);
  };

  let body;
  if (status === 'error') {
    body = (
      <EmptyState
        title={assetSheetCopy.errorTitle}
        body={assetSheetCopy.errorBody}
        mood="warn"
        {...(onRetry === undefined
          ? {}
          : { actionLabel: assetSheetCopy.tryAgain, onAction: onRetry })}
        testID="asset-sheet-error"
      />
    );
  } else if (loading) {
    body = (
      <View testID="asset-sheet-loading" accessibilityState={{ busy: true }}>
        {Array.from({ length: skeletonRows }, (_, index) => (
          <View key={index} style={styles.skeletonRow}>
            <Skeleton
              width={theme.size['avatar-token']}
              height={theme.size['avatar-token']}
              radius="full"
            />
            <View style={styles.text}>
              <Skeleton text="headline" ratio={0.4} />
              <Skeleton text="footnote" ratio={0.7} />
            </View>
          </View>
        ))}
        <ProgressLine
          phase={phase}
          words={assetSheetCopy.loadingWords}
          stuckWords={assetSheetCopy.loadingSlow}
          actions={
            onRetry === undefined ? [] : [{ label: assetSheetCopy.tryAgain, onPress: onRetry }]
          }
          testID="asset-sheet-progress"
        />
      </View>
    );
  } else if (nothingToSend) {
    body = (
      <EmptyState
        title={assetSheetCopy.nothingToSendTitle}
        body={assetSheetCopy.nothingToSendBody}
        {...(onReceive === undefined
          ? {}
          : { actionLabel: assetSheetCopy.receive, onAction: onReceive })}
        testID="asset-sheet-nothing"
      />
    );
  } else if (groups.length === 0) {
    const pasted = isAddress(query.trim(), { strict: false });
    const found = elsewhere > 0;
    body = pasted ? (
      <EmptyState
        title={assetSheetCopy.unsupportedTitle}
        body={assetSheetCopy.unsupportedBody}
        actionLabel={assetSheetCopy.clearSearch}
        onAction={() => {
          setTyped('');
          setQuery('');
        }}
        testID="asset-sheet-unsupported"
      />
    ) : (
      <EmptyState
        title={assetSheetCopy.noMatchTitle(query.trim())}
        body={found ? assetSheetCopy.foundElsewhere(elsewhere) : assetSheetCopy.noMatchBody}
        actionLabel={found ? assetSheetCopy.showAllNetworks : assetSheetCopy.noMatchAction}
        onAction={() => {
          if (found) setNetwork(null);
          else {
            setTyped('');
            setQuery('');
          }
        }}
        testID="asset-sheet-empty"
      />
    );
  } else {
    body = (
      <View>
        {groups.map(({ section, rows: sectionRows }) => (
          <View key={section.id}>
            <SectionHeader title={section.title} testID={`asset-section-${section.id}`} />
            {sectionRows.map((row) => (
              <AssetRow
                key={row.id}
                row={row}
                selected={row.id === selectedId}
                onPress={() => {
                  pick(row);
                }}
              />
            ))}
          </View>
        ))}
      </View>
    );
  }

  return (
    <Sheet visible={visible} title={title} detent="large" onDismiss={onDismiss} testID={testID}>
      {offline ? (
        <Banner
          variant="warning"
          title={assetSheetCopy.offlineTitle}
          message={assetSheetCopy.offlineBody}
          testID="asset-sheet-offline"
        />
      ) : null}
      <TextField
        label={assetSheetCopy.searchLabel}
        placeholder={assetSheetCopy.searchPlaceholder}
        icon="search"
        value={typed}
        onChangeText={(next) => {
          setTyped(next);
          setNotice(null);
        }}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        testID="asset-search"
        trailing={
          typed === '' ? undefined : (
            <IconButton
              icon="close"
              size="sm"
              label={assetSheetCopy.clearField}
              onPress={() => {
                setTyped('');
                setQuery('');
              }}
              testID="asset-search-clear"
            />
          )
        }
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        accessibilityRole="radiogroup"
        accessibilityLabel={assetSheetCopy.networksLabel}
        contentContainerStyle={styles.chips}
        style={styles.chipScroll}
      >
        <Chip
          testID="asset-chip-all"
          label={assetSheetCopy.allNetworks}
          selected={network === null}
          {...(network === null ? { leading: <ChipCheck /> } : {})}
          onPress={() => {
            setNetwork(null);
          }}
        />
        {networks.map((entry) => (
          <Chip
            key={entry.id}
            testID={`asset-chip-${String(entry.id)}`}
            label={entry.name}
            selected={network === entry.id}
            {...(network === entry.id ? { leading: <ChipCheck /> } : {})}
            onPress={() => {
              setNetwork(entry.id);
            }}
          />
        ))}
      </ScrollView>
      {notice === null ? null : (
        <View accessibilityRole="alert" testID="asset-sheet-notice" style={styles.notice}>
          <Announce message={notice} />
          <Icon name="alert" size={theme.size['icon-sm']} color={theme.color.status.warning} />
          <AppText variant="callout" style={styles.noticeText}>
            {notice}
          </AppText>
        </View>
      )}
      {body}
    </Sheet>
  );
}

function ChipCheck() {
  return (
    <Icon name="check" size={theme.size['icon-sm']} color={theme.color.action['on-primary']} />
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['row-min'],
    paddingVertical: theme.space['2'],
  },
  pressed: { opacity: theme.opacity.dimmed },
  // Dimming alone is not enough: the row also says "You have none" in words.
  dimmed: { opacity: theme.opacity.disabled },
  text: { flex: 1, gap: theme.space['0.5'], minWidth: 0 },
  titleLine: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  symbol: { flexShrink: 1 },
  unverified: { color: theme.color.status.warning },
  // The name column gives way instead, so the amount or "You have none" is never cut mid-phrase.
  trailing: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '45%' },
  reason: { alignItems: 'flex-end', flexShrink: 0 },
  words: { textAlign: 'right' },
  figure: { fontVariant: ['tabular-nums'], textAlign: 'right' },
  skeletonRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['row-min'],
  },
  chipScroll: { flexGrow: 0 },
  chips: { gap: theme.space['2'], paddingVertical: theme.space['1'] },
  notice: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  noticeText: { flex: 1 },
});
