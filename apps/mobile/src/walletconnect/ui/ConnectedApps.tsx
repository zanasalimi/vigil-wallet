import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Announce } from '../../components/Announce';
import { AppText, Banner, Button, Sheet, Skeleton, type ButtonProps } from '../../components';
import { Dialog } from '../../components/Dialog';
import { IconButton } from '../../components/IconButton';
import { EmptyState } from '../../components/EmptyState';
import { Monogram } from '../../components/Monogram';
import { PermissionState } from '../../components/PermissionState';
import { ProgressLine } from '../../components/ProgressLine';
import { Spinner } from '../../components/Spinner';
import { useSlowOp } from '../../components/useSlowOp';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { chainName } from '../chains';
import { appsCopy } from '../copy';
import { connectedOn, lastUsedAgo, shortAddress } from '../format';
import type { SessionSummary } from '../manager';
import type { WaitingRead } from '../requests';
import type { ConnectedAppsStatus } from '../useConnectedApps';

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

type Confirming = { kind: 'one'; topic: string } | { kind: 'all' } | null;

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
  const [openTopic, setOpenTopic] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const open = sessions.find((session) => session.topic === openTopic);
  const target =
    confirming?.kind === 'one'
      ? sessions.find((session) => session.topic === confirming.topic)
      : undefined;
  const listed = status === 'ready' && sessions.length > 0;

  return (
    <Screen
      title={appsCopy.title}
      onBack={onBack}
      trailing={<IconButton icon="scan" label={appsCopy.scan} onPress={onScan} testID="scan" />}
      {...(listed
        ? {
            footer: (
              <Button
                label={appsCopy.connectApp}
                variant="primary"
                size="lg"
                onPress={onScan}
                testID="connect-app"
              />
            ),
          }
        : {})}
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

        {status === 'ready' && sessions.length === 0 ? (
          camera === 'denied' ? (
            <PermissionState variant="camera-denied" onAction={onOpenSettings} />
          ) : (
            <EmptyState
              title={appsCopy.emptyTitle}
              body={appsCopy.emptyBody}
              actionLabel={appsCopy.scan}
              onAction={onScan}
            />
          )
        ) : null}

        {listed ? (
          <>
            <View accessibilityRole="list">
              {sessions.map((session) => (
                <AppRow
                  key={session.topic}
                  session={session}
                  now={now}
                  disconnecting={disconnecting.has(session.topic)}
                  busy={disconnectingAll}
                  waiting={waiting.find((item) => item.topic === session.topic) ?? null}
                  onOpen={() => {
                    setOpenTopic(session.topic);
                  }}
                  onDisconnect={() => {
                    setConfirming({ kind: 'one', topic: session.topic });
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
                setConfirming({ kind: 'all' });
              }}
            />
          </>
        ) : null}
      </ScreenScroll>

      <Sheet
        visible={open !== undefined}
        title={open?.domain ?? ''}
        onDismiss={() => {
          setOpenTopic(null);
        }}
        actions={
          <Button
            label={appsCopy.disconnect}
            variant="destructive-soft"
            size="lg"
            onPress={() => {
              if (open !== undefined) setConfirming({ kind: 'one', topic: open.topic });
              setOpenTopic(null);
            }}
          />
        }
      >
        {open === undefined ? null : (
          <View style={styles.detail}>
            <Detail label={appsCopy.detail.account} value={open.account} />
            <Detail
              label={appsCopy.detail.networks}
              value={open.chains.map(chainName).join(', ')}
            />
            <Detail
              label={appsCopy.detail.connected}
              value={connectedOn(open.connectedAt).replace('Connected ', '')}
            />
            <Detail
              label={appsCopy.detail.lastUsed}
              value={lastUsedAgo(open.lastUsedAt, now).replace('Last used ', '')}
            />
          </View>
        )}
      </Sheet>

      <Dialog
        visible={confirming !== null && (confirming.kind === 'all' || target !== undefined)}
        variant="destructive"
        title={
          confirming?.kind === 'one' ? appsCopy.one.title(target?.domain ?? '') : appsCopy.all.title
        }
        body={confirming?.kind === 'one' ? appsCopy.one.body : appsCopy.all.body}
        confirm={{
          label: confirming?.kind === 'one' ? appsCopy.disconnect : appsCopy.disconnectAll,
          onPress: () => {
            const choice = confirming;
            setConfirming(null);
            if (choice?.kind === 'one') onDisconnect(choice.topic);
            else if (choice?.kind === 'all') onDisconnectAll();
          },
        }}
        cancel={{
          label: appsCopy.cancel,
          onPress: () => {
            setConfirming(null);
          },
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
  onOpen: () => void;
  onDisconnect: () => void;
  onDecline: (topic: string, id: number) => void;
}

function AppRow({
  session,
  now,
  disconnecting,
  busy,
  waiting,
  onOpen,
  onDisconnect,
  onDecline,
}: AppRowProps) {
  const subtitle = `${session.chains.map(chainName).join(', ')} · ${lastUsedAgo(
    session.lastUsedAt,
    now,
  )}`;
  return (
    <View>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${session.domain}. ${subtitle}`}
          onPress={onOpen}
          style={styles.rowMain}
        >
          <Monogram name={session.domain} />
          <View style={styles.text}>
            <AppText variant="body" weight="600" numberOfLines={1}>
              {session.domain}
            </AppText>
            <AppText variant="footnote" color="secondary" numberOfLines={1}>
              {`${shortAddress(session.account)} · ${subtitle}`}
            </AppText>
          </View>
        </Pressable>
        {disconnecting || busy ? (
          <Spinner size={theme.size['icon-md']} testID={`disconnecting-${session.topic}`} />
        ) : (
          <IconButton
            icon="unlink"
            label={appsCopy.disconnectRow(session.domain)}
            onPress={onDisconnect}
            testID={`disconnect-${session.topic}`}
          />
        )}
      </View>
      {disconnecting ? <DisconnectingLine /> : null}
      {waiting === null ? null : <WaitingLine read={waiting} onDecline={onDecline} />}
    </View>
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
  return (
    <ProgressLine
      phase={phase}
      words={appsCopy.waiting}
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

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <AppText variant="subhead" color="secondary">
        {label}
      </AppText>
      <AppText variant="callout" selectable={false}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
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
  detail: { gap: theme.space['2'] },
  detailRow: { gap: theme.space['0.5'] },
});
