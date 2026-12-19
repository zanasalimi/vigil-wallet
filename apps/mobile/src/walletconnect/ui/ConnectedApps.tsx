import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import type { Wallet, WalletId } from '../../../modules/signer';
import { Announce } from '../../components/Announce';
import { AppText, Banner, Button, Skeleton, type ButtonProps } from '../../components';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/IconButton';
import { EmptyState } from '../../components/EmptyState';
import { PermissionState } from '../../components/PermissionState';
import { ProgressLine } from '../../components/ProgressLine';
import { Spinner } from '../../components/Spinner';
import { Toast } from '../../components/Toast';
import { WalletChip } from '../../components/WalletChip';
import { explainAfterMs } from '../../components/slowOp';
import { useSlowOp } from '../../components/useSlowOp';
import { riseOut } from '../../motion/rise';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { chainName } from '../chains';
import { appsCopy, connectCopy } from '../copy';
import { agoWords } from '../format';
import type { SessionSummary } from '../manager';
import type { WaitingRead } from '../requests';
import { RequestWaitingSheet } from './RequestWaitingSheet';
import type { ConnectedAppsStatus } from '../useConnectedApps';
import { AppsWalletSheet } from './AppsWalletSheet';
import { DappLogo } from './DappLogo';

export interface ConnectedAppsProps {
  status: ConnectedAppsStatus;
  sessions: readonly SessionSummary[];
  /**
   * The wallets that can hold a connection. With any, the list shows one wallet's apps at a time and the
   * chip under the title changes it; without, every app is listed.
   */
  wallets?: readonly Wallet[];
  /** Unix seconds, for "Last used 2 h ago". */
  now: number;
  /** `reconnecting` while the relay connection is down. */
  state: 'ready' | 'reconnecting';
  waiting: readonly WaitingRead[];
  /** Requests whose read finished and whose sheet opened; only these may say Ready to review. */
  handedOver: readonly string[];
  disconnecting: ReadonlySet<string>;
  disconnectingAll: boolean;
  /** `denied` swaps the empty state for the way to turn the camera on. */
  camera: 'ok' | 'denied';
  onBack: () => void;
  onScan: () => void;
  onOpenSettings: () => void;
  onRetry: () => void;
  onDisconnect: (topic: string) => void;
  /** Gets the apps of the wallet on screen, and only those. */
  onDisconnectAll: (topics: readonly string[]) => void;
  onDecline: (topic: string, id: number) => void;
  /** Runs the read a waiting request is stuck on again; it never repeats a signing request. */
  onRetryRead: (topic: string, id: number) => void;
}

/** How long "Ready to review" stays before the review sheet takes over, as in the kit. */
const readyHoldMs = 1300;

/** True when the session's wallet is one of the wallets this screen lists. */
function walletKnown(session: SessionSummary, wallets: readonly { id: WalletId }[]): boolean {
  return wallets.some((wallet) => wallet.id === session.walletId);
}

/**
 * A session no listed wallet can be matched to, because it has none or its wallet is not in the list,
 * is shown under every wallet: hiding a connected app would leave the person unable to see it or
 * disconnect it.
 */
function belongsTo(
  session: SessionSummary,
  wallet: WalletId,
  wallets: readonly { id: WalletId }[],
): boolean {
  return session.walletId === wallet || !walletKnown(session, wallets);
}

interface Shown {
  read: WaitingRead;
  at: number;
  ready: boolean;
}

interface Removed {
  topic: string;
  domain: string;
  /** True while the snackbar still offers Undo, so the app is still connected. */
  pending: boolean;
}

export function ConnectedApps({
  status,
  sessions,
  wallets = [],
  now,
  state,
  waiting,
  handedOver,
  disconnecting,
  disconnectingAll,
  camera,
  onBack,
  onScan,
  onOpenSettings,
  onRetry,
  onDisconnect,
  onDisconnectAll,
  onDecline,
  onRetryRead,
}: ConnectedAppsProps) {
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [pickedWallet, setPickedWallet] = useState<WalletId | null>(null);
  const [choosingWallet, setChoosingWallet] = useState(false);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [sheet, setSheet] = useState<Shown | null>(null);
  // The request the user cancelled, so a list that still holds it for a moment does not bring the sheet back.
  const cancelled = useRef<string | null>(null);
  const first = waiting[0];
  const firstKey = first === undefined ? null : `${first.topic}:${String(first.id)}`;
  const sheetKey = sheet === null ? null : `${sheet.read.topic}:${String(sheet.read.id)}`;
  // A read that ends before the words appear is a fast request: say the review is ready for a
  // moment instead of flashing the sheet away. Any later end just closes it.
  useEffect(() => {
    if (first !== undefined) {
      if (firstKey === cancelled.current) return;
      if (sheetKey !== firstKey) setSheet({ read: first, at: Date.now(), ready: false });
      return;
    }
    if (sheet === null || sheet.ready) return;
    // A read that failed or was refused must go straight to its refusal, never say it is ready.
    const opened = sheetKey !== null && handedOver.includes(sheetKey);
    if (opened && Date.now() - sheet.at < explainAfterMs) setSheet({ ...sheet, ready: true });
    else setSheet(null);
  }, [first, firstKey, handedOver, sheet, sheetKey]);
  useEffect(() => {
    if (sheet?.ready !== true) return;
    const timer = setTimeout(() => {
      setSheet(null);
    }, readyHoldMs);
    return () => {
      clearTimeout(timer);
    };
  }, [sheet?.ready]);
  const cancelRead = (topic: string, id: number) => {
    cancelled.current = `${topic}:${String(id)}`;
    setSheet(null);
    onDecline(topic, id);
  };
  // The latest disconnect and removal, for the cleanup that must not miss a pending one.
  const latest = useRef({ removed, onDisconnect });
  latest.current = { removed, onDisconnect };
  // Like the kit, the first wallet is the one on screen until another is picked.
  const walletShown = wallets.find((wallet) => wallet.id === pickedWallet) ?? wallets[0];
  const scoped =
    walletShown === undefined
      ? sessions
      : sessions.filter((session) => belongsTo(session, walletShown.id, wallets));
  const counts = new Map<WalletId, number>(
    wallets.map((wallet) => [
      wallet.id,
      sessions.filter((session) => belongsTo(session, wallet.id, wallets)).length,
    ]),
  );
  const shown = scoped.filter((session) => !(removed?.pending && removed.topic === session.topic));
  const listed = status === 'ready' && shown.length > 0;
  // An iPhone toast only says Disconnected once the app has really left the list.
  const listedTopics = new Set(sessions.map((session) => session.topic));

  // Leaving the screen before the snackbar ends still disconnects the app.
  useEffect(
    () => () => {
      const { removed: last, onDisconnect: disconnect } = latest.current;
      if (last?.pending) disconnect(last.topic);
    },
    [],
  );

  const commit = (topic: string) => {
    onDisconnect(topic);
  };
  const remove = (session: SessionSummary) => {
    // Only one app waits for Undo at a time: the earlier one is gone for good.
    if (removed?.pending) commit(removed.topic);
    // Android's snackbar can take a disconnect back, so the real one waits until it has gone.
    if (Platform.OS === 'android') {
      setRemoved({ topic: session.topic, domain: session.domain, pending: true });
    } else {
      commit(session.topic);
      setRemoved({ topic: session.topic, domain: session.domain, pending: false });
    }
  };

  return (
    <Screen
      title={appsCopy.title}
      onBack={onBack}
      trailing={<IconButton icon="scan" label={appsCopy.scan} onPress={onScan} testID="scan" />}
    >
      <ScreenScroll>
        {walletShown === undefined || status === 'loading' ? null : (
          <View style={styles.wallet}>
            <WalletChip
              name={walletShown.name}
              address={walletShown.address}
              kind={walletShown.kind}
              {...(wallets.length > 1
                ? {
                    onPress: () => {
                      setChoosingWallet(true);
                    },
                    pressLabel: appsCopy.wallet.chipLabel(walletShown.name),
                  }
                : {})}
              testID="apps-wallet-chip"
            />
          </View>
        )}
        {state === 'reconnecting' ? (
          <View style={styles.reconnecting} testID="reconnecting">
            <Spinner size={theme.size['icon-sm']} />
            <View style={styles.reconnectingText}>
              <AppText variant="callout" weight="600">
                {appsCopy.reconnecting}
              </AppText>
              <AppText variant="footnote" color="secondary">
                {appsCopy.offline}
              </AppText>
            </View>
            <Announce message={`${appsCopy.reconnecting} ${appsCopy.offline}`} />
          </View>
        ) : null}

        {status === 'loading' ? <LoadingRows /> : null}

        {status === 'error' ? (
          <Banner
            variant="warning"
            title={appsCopy.errorBody}
            message=""
            actionLabel={appsCopy.retry}
            onAction={onRetry}
            testID="apps-error"
          />
        ) : null}

        {status === 'ready' && shown.length === 0 && !removed?.pending ? (
          camera === 'denied' ? (
            <PermissionState variant="camera-denied" onAction={onOpenSettings} />
          ) : (
            <View style={styles.empty}>
              <EmptyState
                title={appsCopy.emptyTitle}
                body={appsCopy.emptyBody}
                actionLabel={appsCopy.scan}
                actionIcon="scan"
                onAction={onScan}
              />
            </View>
          )
        ) : null}

        {listed ? (
          <>
            <View accessibilityRole="list">
              {shown.map((session) => (
                <AppRow
                  key={session.topic}
                  session={session}
                  walletUnknown={walletShown !== undefined && !walletKnown(session, wallets)}
                  now={now}
                  disconnecting={disconnecting.has(session.topic)}
                  busy={disconnectingAll}
                  onDisconnect={() => {
                    remove(session);
                  }}
                />
              ))}
            </View>
            <AppText variant="footnote" color="tertiary" style={styles.note}>
              {appsCopy.note}
            </AppText>
            <DisconnectAllButton
              busy={disconnectingAll}
              onPress={() => {
                setConfirmingAll(true);
              }}
            />
          </>
        ) : null}
      </ScreenScroll>

      <Dialog
        visible={confirmingAll}
        variant="destructive"
        icon="unlink"
        tone="neutral"
        title={appsCopy.all.title(walletShown?.name ?? null)}
        body={appsCopy.all.body(walletShown?.name ?? null)}
        confirm={{
          label: appsCopy.disconnectAll,
          onPress: () => {
            setConfirmingAll(false);
            onDisconnectAll(scoped.map((session) => session.topic));
          },
        }}
        cancel={{
          label: appsCopy.cancel,
          onPress: () => {
            setConfirmingAll(false);
          },
        }}
      />

      {walletShown === undefined ? null : (
        <AppsWalletSheet
          visible={choosingWallet}
          wallets={wallets}
          selected={walletShown.id}
          counts={counts}
          onPick={(wallet) => {
            setPickedWallet(wallet.id);
            setChoosingWallet(false);
          }}
          onDismiss={() => {
            setChoosingWallet(false);
          }}
        />
      )}

      <Toast
        visible={removed !== null && (removed.pending || !listedTopics.has(removed.topic))}
        caption={appsCopy.disconnectedCaption}
        message={removed === null ? '' : removed.domain}
        {...(removed?.pending === true
          ? {
              actionLabel: appsCopy.undo,
              onAction: () => {
                setRemoved(null);
              },
            }
          : {})}
        onDismiss={() => {
          if (removed?.pending) commit(removed.topic);
          setRemoved(null);
        }}
      />
      {sheet === null ? null : (
        <RequestWaitingSheet
          key={`${sheet.read.topic}:${String(sheet.read.id)}`}
          read={sheet.read}
          ready={sheet.ready}
          onCancel={cancelRead}
          onRetry={onRetryRead}
        />
      )}
    </Screen>
  );
}

function LoadingRows() {
  return (
    <View testID="apps-loading" accessibilityLabel={appsCopy.loading} accessible>
      {[0.4, 0.3, 0.36].map((ratio) => (
        <View key={ratio} style={styles.row}>
          <Skeleton
            width={theme.size['avatar-token']}
            height={theme.size['avatar-token']}
            radius="full"
          />
          <View style={styles.text}>
            <Skeleton width={`${String(ratio * 100)}%`} height={theme.space['4']} />
            <Skeleton width="62%" height={theme.space['3']} />
          </View>
        </View>
      ))}
    </View>
  );
}

interface AppRowProps {
  session: SessionSummary;
  /** The wallet list is known and none of its wallets holds this app. */
  walletUnknown: boolean;
  now: number;
  disconnecting: boolean;
  /** Every app is being disconnected: the spinner shows, the one line lives under the button. */
  busy: boolean;
  onDisconnect: () => void;
}

function AppRow({ session, walletUnknown, now, disconnecting, busy, onDisconnect }: AppRowProps) {
  const networks = `${session.chains.map(chainName).join(', ')} \u00b7 ${agoWords(session.lastUsedAt, now)}`;
  // The kit runs what the app calls itself into the same line as the networks, and lets it wrap.
  const detail =
    session.claimedName === undefined
      ? networks
      : `${connectCopy.callsItselfInline(session.claimedName)} \u00b7 ${networks}`;
  const label = [
    session.verified ? `${session.domain}, ${connectCopy.verified}` : session.domain,
    detail,
    ...(walletUnknown ? [appsCopy.wallet.unknown] : []),
  ].join('. ');
  return (
    <Animated.View exiting={riseOut} layout={LinearTransition.springify()}>
      <View testID={`app-row-${session.topic}`} style={styles.row}>
        <View accessible accessibilityLabel={label} style={styles.rowMain}>
          <DappLogo host={session.domain} />
          <View style={styles.text}>
            <View style={styles.domain}>
              <AppText variant="row-title" weight="600" numberOfLines={1} style={styles.domainText}>
                {session.domain}
              </AppText>
              {session.verified ? (
                <View testID="verified-check">
                  <Icon
                    name="checkCircle"
                    size={theme.size['icon-sm']}
                    color={theme.color.status.safe}
                  />
                </View>
              ) : null}
            </View>
            <AppText variant="detail" color="secondary" style={styles.detail}>
              {detail}
            </AppText>
            {walletUnknown ? (
              <AppText variant="footnote" color="tertiary">
                {appsCopy.wallet.unknown}
              </AppText>
            ) : null}
          </View>
        </View>
        {disconnecting || busy ? (
          <Spinner size={theme.size['icon-md']} testID={`disconnecting-${session.topic}`} />
        ) : (
          <IconButton
            icon="unlink"
            size="sm"
            label={appsCopy.disconnectRow(session.domain)}
            onPress={onDisconnect}
            testID={`disconnect-${session.topic}`}
          />
        )}
      </View>
      {disconnecting ? <DisconnectingLine /> : null}
    </Animated.View>
  );
}

function DisconnectingLine() {
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: true, attempt });
  return (
    <ProgressLine
      phase={phase}
      words={appsCopy.disconnecting}
      stuckWords={appsCopy.disconnectingStuck}
      actions={[
        {
          label: appsCopy.keepWaiting,
          onPress: () => {
            setAttempt((value) => value + 1);
          },
        },
      ]}
      testID="disconnecting-line"
    />
  );
}

function DisconnectAllButton({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  const state: ButtonProps['state'] = busy ? 'loading' : 'default';
  const phase = useSlowOp({ running: busy });
  return (
    <>
      <Button
        label={appsCopy.disconnectAll}
        variant="ghost-destructive"
        size="md"
        state={state}
        onPress={onPress}
        testID="disconnect-all"
      />
      <ProgressLine
        phase={phase}
        words={appsCopy.disconnecting}
        stuckWords={appsCopy.disconnectingStuck}
        testID="disconnect-all-line"
      />
    </>
  );
}

const styles = StyleSheet.create({
  // The kit leaves 8 points more above the mascot than the shared empty state does.
  empty: { marginTop: theme.space['2'] },
  // The kit pads a row 10 above and below and sets its parts 14 apart.
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3.5'],
    paddingVertical: theme.space['2.5'],
  },
  rowMain: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: theme.space['3.5'],
  },
  text: { flex: 1, gap: theme.space['0.5'] },
  domain: { alignItems: 'center', columnGap: theme.space['1.5'], flexDirection: 'row' },
  domainText: { flexShrink: 1 },
  detail: { lineHeight: 19 },
  note: { marginTop: theme.space['3'] },
  // The kit tucks the chip 6 under the title and leaves 14 before the list.
  wallet: { marginBottom: theme.space['3.5'], marginTop: -theme.space['1.5'] },
  reconnecting: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    paddingVertical: theme.space['3'],
  },
  reconnectingText: { flex: 1 },
});
