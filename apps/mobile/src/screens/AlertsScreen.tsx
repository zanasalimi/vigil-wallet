import { useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { AlertBanners } from '../alerts/AlertBanners';
import { presentAlert } from '../alerts/present';
import { handledAlerts, openAlerts } from '../alerts/state';
import type { Alert } from '../alerts/types';
import { useAlerts } from '../alerts/useAlerts';
import { AlertCard, type AlertCardVariant } from '../components/AlertCard';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { GuardPill, type GuardPillTone } from '../components/GuardPill';
import { haptic } from '../components/haptics';
import { SegmentedControl } from '../components/SegmentedControl';
import { Skeleton } from '../components/Skeleton';
import { alertsCopy } from '../copy/alerts';
import { theme } from '../theme';
import { formatAbsolute, formatUpdated } from '../time/time';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

export interface AlertsScreenProps {
  onBack: () => void;
  onOpenAlert: (key: string) => void;
  onReviewApprovals: () => void;
}

type Filter = 'open' | 'handled';

function pillOf(
  open: number,
  loaded: boolean,
  feed: 'ok' | 'cant-check' | 'limited',
): { tone: GuardPillTone; label: string } {
  if (open > 0) return { tone: 'danger', label: alertsCopy.pill.needsYou(open) };
  if (feed !== 'ok' || !loaded) return { tone: 'warning', label: alertsCopy.pill.cantCheck };
  return { tone: 'safe', label: alertsCopy.pill.allClear };
}

function variantOf(alert: Alert): AlertCardVariant {
  if (alert.state === 'expected') return 'expected';
  if (alert.state !== 'open') return 'acknowledged';
  return alert.level === 'red' ? 'critical' : 'warning';
}

/** The alert center: what needs attention, what was handled, and whether Vigil can still see. */
export function AlertsScreen({ onBack, onOpenAlert, onReviewApprovals }: AlertsScreenProps) {
  const wallet = useWallet();
  const { data, state, controller } = useAlerts();
  const [filter, setFilter] = useState<Filter>('open');
  const now = wallet.nowMs();
  const open = openAlerts(data);
  const handled = handledAlerts(data);
  const shown = filter === 'open' ? open : handled;
  const pill = pillOf(open.length, state.loaded, state.feed);
  const failedFirst = !state.loaded && state.feed !== 'ok' && data.items.length === 0;

  return (
    <Screen
      title={alertsCopy.title}
      heading="large"
      onBack={onBack}
      trailing={<GuardPill tone={pill.tone} label={pill.label} testID="alerts-pill" />}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={state.checking}
            onRefresh={() => {
              if (Platform.OS === 'ios') haptic('primary-press');
              void controller.refresh('pull');
            }}
            tintColor={theme.color.text.secondary}
          />
        }
      >
        <AlertBanners
          surface="alerts"
          onOpenAlerts={() => undefined}
          onReviewApprovals={() => {
            controller.dismissGap();
            onReviewApprovals();
          }}
        />
        <SegmentedControl
          label={alertsCopy.tabs.label}
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'open', label: alertsCopy.tabs.open, testID: 'alerts-tab-open' },
            { key: 'handled', label: alertsCopy.tabs.handled, testID: 'alerts-tab-handled' },
          ]}
        />

        {failedFirst ? (
          <EmptyState
            icon="warning"
            title={alertsCopy.cantCheck.title}
            body={alertsCopy.cantCheck.body}
            actionLabel={alertsCopy.cantCheck.retry}
            onAction={() => {
              void controller.refresh('pull');
            }}
            testID="alerts-cant-check"
          />
        ) : !state.loaded && state.checking && data.items.length === 0 ? (
          <View
            style={styles.skeletons}
            accessible
            accessibilityState={{ busy: true }}
            accessibilityLabel={alertsCopy.checking}
          >
            <Skeleton width="100%" height={theme.size['row-min']} radius="md" />
            <Skeleton width="100%" height={theme.size['row-min']} radius="md" />
          </View>
        ) : shown.length === 0 ? (
          filter === 'open' ? (
            <EmptyState
              mood="happy"
              title={alertsCopy.empty.title}
              body={alertsCopy.empty.body}
              testID="alerts-empty"
            />
          ) : (
            <EmptyState
              mood="idle"
              title={alertsCopy.empty.handledTitle}
              body={alertsCopy.empty.handledBody}
              testID="alerts-empty-handled"
            />
          )
        ) : (
          <View style={styles.list}>
            {shown.map((alert) => {
              const view = presentAlert(alert, null);
              const variant = variantOf(alert);
              const expired = alert.expectedUntilMs;
              return (
                <View key={alert.key} style={styles.item}>
                  <AlertCard
                    variant={variant}
                    title={view.title}
                    body={view.body}
                    time={formatUpdated(alert.lastSeenMs, now)}
                    repeats={alert.count}
                    {...(variant === 'expected' && expired !== null
                      ? { note: alertsCopy.expectedUntil(formatAbsolute(expired)) }
                      : {})}
                    testID={`alert-card-${alert.key}`}
                    onOpen={() => {
                      onOpenAlert(alert.key);
                    }}
                    {...(alert.state === 'open' && alert.role === 'spender' && alert.level === 'red'
                      ? {
                          action: {
                            label: alertsCopy.revokeNow,
                            onPress: () => {
                              onOpenAlert(alert.key);
                            },
                          },
                        }
                      : {})}
                  />
                  {variant === 'expected' ? (
                    <Button
                      label={alertsCopy.undo}
                      variant="ghost"
                      size="sm"
                      onPress={() => {
                        controller.undoExpected(alert.key);
                      }}
                      testID={`alert-undo-${alert.key}`}
                    />
                  ) : null}
                </View>
              );
            })}
          </View>
        )}

        {state.lastCheckedMs === null ? null : (
          <AppText variant="footnote" color="secondary" style={styles.updated}>
            {alertsCopy.updated(formatUpdated(state.lastCheckedMs, now))}
          </AppText>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
    gap: theme.space['3'],
  },
  list: { gap: theme.space['3'] },
  item: { gap: theme.space['1'], alignItems: 'stretch' },
  skeletons: { gap: theme.space['2'] },
  updated: { textAlign: 'center' },
});
