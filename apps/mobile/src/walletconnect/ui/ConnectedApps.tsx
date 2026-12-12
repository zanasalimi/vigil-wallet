import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText, Button, Row, Sheet } from '../../components';
import { theme } from '../../theme';
import { chainName } from '../chains';
import { connectedOn, lastUsedAgo, shortAddress } from '../format';
import type { SessionSummary } from '../manager';

export interface ConnectedAppsProps {
  sessions: readonly SessionSummary[];
  /** Unix seconds, for "Last used 2 h ago". */
  now: number;
  /** `reconnecting` while the relay connection is down. */
  state: 'ready' | 'reconnecting';
  onConnectApp: () => void;
  onDisconnect: (topic: string) => void;
  onDisconnectAll: () => void;
}

export function ConnectedApps({
  sessions,
  now,
  state,
  onConnectApp,
  onDisconnect,
  onDisconnectAll,
}: ConnectedAppsProps) {
  const [openTopic, setOpenTopic] = useState<string | null>(null);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const open = sessions.find((session) => session.topic === openTopic);

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="title-1" accessibilityRole="header">
          Connected apps
        </AppText>
        {state === 'reconnecting' ? (
          <>
            <Announce message="Reconnecting…" />
            <AppText variant="footnote" color="secondary" {...liveRegion('polite')}>
              Reconnecting…
            </AppText>
          </>
        ) : null}
        {sessions.length === 0 ? (
          <View style={styles.empty}>
            <AppText variant="headline">No connected apps</AppText>
            <AppText variant="body" color="secondary" style={styles.centered}>
              Connect to a dapp by scanning its WalletConnect code.
            </AppText>
            <Button label="Connect an app" variant="primary" size="lg" onPress={onConnectApp} />
          </View>
        ) : (
          <>
            <View>
              {sessions.map((session) => (
                <Row
                  key={session.topic}
                  variant="navigation"
                  control="chevron"
                  title={session.domain}
                  subtitle={`${shortAddress(session.account)} · ${session.chains.map(chainName).join(', ')}`}
                  value={connectedOn(session.connectedAt)}
                  subValue={lastUsedAgo(session.lastUsedAt, now)}
                  onPress={() => {
                    setOpenTopic(session.topic);
                  }}
                />
              ))}
            </View>
            <Button label="Connect an app" variant="secondary" size="md" onPress={onConnectApp} />
            <Button
              label="Disconnect all"
              variant="destructive"
              size="md"
              onPress={() => {
                setConfirmingAll(true);
              }}
            />
          </>
        )}
      </ScrollView>

      <Sheet
        visible={open !== undefined}
        title={open?.domain ?? ''}
        onDismiss={() => {
          setOpenTopic(null);
        }}
        actions={
          <Button
            label="Disconnect"
            variant="destructive-soft"
            size="lg"
            onPress={() => {
              if (open !== undefined) onDisconnect(open.topic);
              setOpenTopic(null);
            }}
          />
        }
      >
        {open === undefined ? null : (
          <View style={styles.detail}>
            <Detail label="Account" value={open.account} />
            <Detail label="Networks" value={open.chains.map(chainName).join(', ')} />
            <Detail
              label="Connected"
              value={connectedOn(open.connectedAt).replace('Connected ', '')}
            />
            <Detail
              label="Last used"
              value={lastUsedAgo(open.lastUsedAt, now).replace('Last used ', '')}
            />
          </View>
        )}
      </Sheet>

      <Sheet
        visible={confirmingAll}
        title="Disconnect all apps?"
        onDismiss={() => {
          setConfirmingAll(false);
        }}
        actions={
          <View style={styles.detail}>
            <Button
              label="Disconnect all"
              variant="destructive"
              size="lg"
              testID="confirm-disconnect-all"
              onPress={() => {
                setConfirmingAll(false);
                onDisconnectAll();
              }}
            />
            <Button
              label="Cancel"
              variant="ghost"
              size="md"
              testID="cancel-disconnect-all"
              onPress={() => {
                setConfirmingAll(false);
              }}
            />
          </View>
        }
      >
        <AppText variant="body" color="secondary">
          They'll need to connect again to ask you for anything.
        </AppText>
      </Sheet>
    </SafeAreaView>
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
  screen: { flex: 1, backgroundColor: theme.color.background.canvas },
  content: { padding: theme.space['screen-gutter'], gap: theme.space['section-gap'] },
  empty: { alignItems: 'center', gap: theme.space['3'], paddingVertical: theme.space['10'] },
  centered: { textAlign: 'center' },
  detail: { gap: theme.space['2'] },
  detailRow: { gap: theme.space['0.5'] },
});
import { Announce } from '../../components/Announce';
import { liveRegion } from '../../components/a11y';
