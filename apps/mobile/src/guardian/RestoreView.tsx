import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { copy } from '../copy/copy';
import { VaultSources, type CameraAccess } from '../recovery/VaultSources';
import { Screen } from '../screens/Screen';
import { theme } from '../theme';
import type { VaultCandidate } from '../wallet/native';
import type { GuardianRestore } from './restore';

export type GuardianRestoreStatus =
  { kind: 'scan' } | { kind: 'checking' } | { kind: GuardianRestore };

export interface GuardianRestoreViewProps {
  status: GuardianRestoreStatus;
  camera: CameraAccess | null;
  onAdd: (candidate: VaultCandidate) => void;
  onDone: () => void;
  onRetry: () => void;
}

const failures = {
  'not-a-vault': ['restoreNotVaultTitle', 'restoreNotVaultBody'],
  unreadable: ['restoreUnreadableTitle', 'restoreUnreadableBody'],
  declined: ['restoreDeclinedTitle', 'restoreDeclinedBody'],
  full: ['restoreFullTitle', 'restoreFullBody'],
  refused: ['restoreRefusedTitle', 'restoreRefusedBody'],
} as const;

/** A guardian phone restored from its words or file finds its vault again from the code the main phone shows. */
export function GuardianRestoreView({
  status,
  camera,
  onAdd,
  onDone,
  onRetry,
}: GuardianRestoreViewProps) {
  const text = copy.guardianMode;
  return (
    <Screen title={text.restoreTitle}>
      <View style={styles.content}>
        {status.kind === 'scan' ? (
          <>
            <AppText variant="body" color="secondary">
              {text.restoreBody}
            </AppText>
            <VaultSources camera={camera} onAdd={onAdd} />
          </>
        ) : status.kind === 'checking' ? (
          <View
            style={styles.content}
            accessible
            accessibilityState={{ busy: true }}
            accessibilityLabel={text.restoreChecking}
            testID="guardian-restore-checking"
          >
            <Skeleton width="100%" height={theme.size['row-min']} radius="md" />
          </View>
        ) : status.kind === 'pinned' ? (
          <>
            <EmptyState
              icon="check"
              title={text.restoreDone}
              body={text.restoreDoneBody}
              testID="guardian-restore-done"
            />
            <Button label={copy.common.done} width="full" onPress={onDone} />
          </>
        ) : (
          <EmptyState
            icon="warning"
            title={text[failures[status.kind][0]]}
            body={text[failures[status.kind][1]]}
            actionLabel={copy.common.retry}
            onAction={onRetry}
            testID={`guardian-restore-${status.kind}`}
          />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'], paddingHorizontal: theme.space['screen-gutter'] },
});
