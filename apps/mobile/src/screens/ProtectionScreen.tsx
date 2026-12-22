import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { NotificationPermissionSheet } from '../alerts/NotificationPermissionSheet';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { IconPlate } from '../components/IconPlate';
import { protectionCopy } from '../copy/protection';
import { groupNetworks, groupReasons } from '../protection/networkName';
import { useProtectionStatus } from '../protection/source';
import type { ProtectionReason } from '../protection/status';
import { useNotificationPermission } from '../push/usePermission';
import { theme } from '../theme';
import { Screen } from './Screen';

const bodies = {
  checking: protectionCopy.screen.checkingBody,
  offline: protectionCopy.screen.offlineBody,
  protected: protectionCopy.screen.safeBody,
} as const;

const serverReasons: readonly ProtectionReason[] = ['backend_unverified', 'simulation_unavailable'];

/**
 * The top line says what the server's state means, in the words Settings and Networks use. A
 * silent server is said once there, so its own banner would only repeat it.
 */
function limitedLine(reasons: readonly ProtectionReason[]): {
  body: string;
  skip: ProtectionReason | null;
} {
  if (reasons.includes('backend_unreachable')) {
    return { body: protectionCopy.serverState.unreachable, skip: 'backend_unreachable' };
  }
  if (serverReasons.some((reason) => reasons.includes(reason))) {
    return { body: protectionCopy.serverState.unreliable, skip: null };
  }
  return { body: protectionCopy.screen.limitedBody, skip: null };
}

/** Every reason the status holds, one notice each naming all its networks, in the core's order. */
export function ProtectionScreen({ onBack }: { onBack: () => void }) {
  const status = useProtectionStatus();
  const permission = useNotificationPermission();
  const [asking, setAsking] = useState(false);
  const line = limitedLine(status.reasons.map((entry) => entry.reason));
  const reasons = groupReasons(status.reasons).flatMap((group) => {
    if (group.reason === line.skip) return [];
    const words = protectionCopy.reason(
      group.reason,
      groupNetworks(group),
      null,
      group.chainIds.length > 1,
    );
    return words === null ? [] : [{ key: group.reason, reason: group.reason, ...words }];
  });
  return (
    <Screen title={protectionCopy.screen.title} onBack={onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        {status.level === 'protected' ? (
          <>
            <IconPlate icon="shieldCheck" tone="safe" testID="protection-plate" />
            <AppText variant="headline" style={styles.centered}>
              {protectionCopy.screen.safe}
            </AppText>
          </>
        ) : null}
        <AppText
          color="secondary"
          style={status.level === 'protected' ? styles.centered : undefined}
        >
          {status.level === 'limited' ? line.body : bodies[status.level]}
        </AppText>
        {status.level === 'limited'
          ? reasons.map((reason) => (
              <Banner
                key={reason.key}
                variant="warning"
                title={reason.title}
                message={reason.line}
                {...(reason.reason === 'alerts_off'
                  ? {
                      actionLabel: reason.action,
                      onAction: () => {
                        setAsking(true);
                      },
                    }
                  : {})}
                testID={`protection-reason-${reason.key}`}
              />
            ))
          : null}
      </ScrollView>
      <NotificationPermissionSheet
        visible={asking}
        permission={permission.permission}
        turnOn={permission.turnOn}
        openSettings={permission.openSettings}
        onDismiss={() => {
          setAsking(false);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignItems: 'stretch',
    gap: theme.space['4'],
    padding: theme.space['4'],
  },
  centered: { textAlign: 'center' },
});
