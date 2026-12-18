import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import { Announce } from '../../components/Announce';
import { AppText, Banner, Button, Skeleton, type ButtonProps } from '../../components';
import { Dialog } from '../../components/Dialog';
import { IconButton } from '../../components/IconButton';
import { EmptyState } from '../../components/EmptyState';
import { PermissionState } from '../../components/PermissionState';
import { ProgressLine } from '../../components/ProgressLine';
import { Spinner } from '../../components/Spinner';
import { Toast } from '../../components/Toast';
import { useSlowOp } from '../../components/useSlowOp';
import { riseOut } from '../../motion/rise';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { chainName, knownChainName } from '../chains';
import { appsCopy, connectCopy } from '../copy';
import { agoWords } from '../format';
import type { SessionSummary } from '../manager';
import type { WaitingRead } from '../requests';
import type { ConnectedAppsStatus } from '../useConnectedApps';
import { DappLogo } from './DappLogo';

export interface ConnectedAppsProps {
  status: ConnectedAppsStatus;
  sessions: readonly SessionSummary[];
  /** Unix seconds, for "Last used 2 h ago". */
  now: number;
  /** `reconnecting` while the relay connection is down. */
  state: 'ready' | 'reconnecting';
  waiting: readonly WaitingRead[];
  disconnecting: ReadonlySet<string>;
  disconnectingAll: boolean;
  /** `denied` swaps the empty state for the way to turn the camera on. */
  camera: 'ok' | 'denied';
  onBack: () => void;
  onScan: () => void;
  onOpenSettings: () => void;
  onRetry: () => void;
  onDisconnect: (topic: string) => void;
  onDisconnectAll: () => void;
  onDecline: (topic: string, id: number) => void;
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
  now,
  state,
  waiting,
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
}: ConnectedAppsProps) {
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [removed, setRemoved] = useState<Removed | null>(null);
  // The latest disconnect and removal, for the cleanup that must not miss a pending one.
  const latest = useRef({ removed, onDisconnect });
  latest.current = { removed, onDisconnect };
  const shown = sessions.filter(
    (session) => !(removed?.pending && removed.topic === session.topic),
  );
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
                  now={now}
                  disconnecting={disconnecting.has(session.topic)}
                  busy={disconnectingAll}
                  waiting={waiting.find((item) => item.topic === session.topic) ?? null}
                  onDisconnect={() => {
                    remove(session);
                  }}
                  onDecline={onDecline}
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
        title={appsCopy.all.title}
        body={appsCopy.all.body}
        confirm={{
          label: appsCopy.disconnectAll,
          onPress: () => {
            setConfirmingAll(false);
            onDisconnectAll();
          },
        }}
        cancel={{
          label: appsCopy.cancel,
          onPress: () => {
            setConfirmingAll(false);
          },
        }}
      />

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
  now: number;
  disconnecting: boolean;
  /** Every app is being disconnected: the spinner shows, the one line lives under the button. */
  busy: boolean;
  waiting: WaitingRead | null;
  onDisconnect: () => void;
  onDecline: (topic: string, id: number) => void;
}

function AppRow({
  session,
  now,
  disconnecting,
  busy,
  waiting,
  onDisconnect,
  onDecline,
}: AppRowProps) {
  const subtitle = `${session.chains.map(chainName).join(', ')} \u00b7 ${agoWords(session.lastUsedAt, now)}`;
  const label = [
    session.domain,
    session.claimedName === undefined ? null : connectCopy.callsItself(session.claimedName),
    subtitle,
  ]
    .filter((part) => part !== null)
    .join('. ');
  return (
    <Animated.View exiting={riseOut} layout={LinearTransition.springify()}>
      <View style={styles.row}>
        <View accessible accessibilityLabel={label} style={styles.rowMain}>
          <DappLogo host={session.domain} />
          <View style={styles.text}>
            <AppText variant="body" weight="600" numberOfLines={1}>
              {session.domain}
            </AppText>
            {session.claimedName === undefined ? null : (
              <AppText variant="footnote" color="secondary" numberOfLines={1}>
                {connectCopy.callsItself(session.claimedName)}
              </AppText>
            )}
            <AppText variant="footnote" color="secondary" numberOfLines={1}>
              {subtitle}
            </AppText>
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
      {waiting === null ? null : <WaitingLine read={waiting} onDecline={onDecline} />}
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

function WaitingLine({
  read,
  onDecline,
}: {
  read: WaitingRead;
  onDecline: (topic: string, id: number) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: true, attempt });
  const network = read.chainId === undefined ? null : knownChainName(read.chainId);
  return (
    <ProgressLine
      phase={phase}
      words={appsCopy.waiting(network)}
      stuckTitle={appsCopy.waitingSlow(network)}
      stuckWords={appsCopy.waitingStuck}
      actions={[
        {
          label: appsCopy.keepWaiting,
          onPress: () => {
            setAttempt((value) => value + 1);
          },
        },
        {
          label: appsCopy.decline,
          onPress: () => {
            onDecline(read.topic, read.id);
          },
        },
      ]}
      testID={`waiting-${String(read.id)}`}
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
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['row-min'],
  },
  rowMain: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['row-min'],
  },
  text: { flex: 1, gap: theme.space['0.5'] },
  note: { marginTop: theme.space['3'] },
  reconnecting: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    paddingVertical: theme.space['3'],
  },
  reconnectingText: { flex: 1 },
});
