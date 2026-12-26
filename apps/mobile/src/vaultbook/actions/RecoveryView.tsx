import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { CheckRow } from '../../components/CheckRow';
import { GuardianMark } from '../../components/GuardianMark';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { ProgressLine } from '../../components/ProgressLine';
import { RoleChip } from '../../components/RoleChip';
import type { SlowOpPhase } from '../../components/slowOp';
import { displayVaultName } from '../../components/vaultName';
import { vaultActionCopy } from '../../copy/vaultActions';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import type { RecoveryCandidate } from '../service';

const text = vaultActionCopy.recovery;

export type RecoveryStage =
  | { kind: 'looking' }
  | {
      kind: 'list';
      candidates: readonly RecoveryCandidate[];
      /** The candidate whose native confirmation window is open. */
      verifying: string | null;
      verified: readonly string[];
      /** A candidate the signer could not take, with the number of wallets the list holds at most. */
      full?: { id: string; max: number };
    }
  | { kind: 'error' }
  | { kind: 'offline' };

export interface RecoveryViewProps {
  stage: RecoveryStage;
  phase: SlowOpPhase;
  onVerify: (id: string) => void;
  onNotMine: (id: string) => void;
  /** Opens the picker for a wallet to remove, from the full-list notice. */
  onChooseRemove: () => void;
  onDone: () => void;
  onLater: () => void;
  onRetry: () => void;
  onKeepWaiting: () => void;
  /** Nothing was found, so the screen is never shown. */
  onSkip: () => void;
}

/** After a restore: the vaults the network says belong to this wallet, to confirm one by one. */
export function RecoveryView(props: RecoveryViewProps) {
  const { stage } = props;
  const empty = stage.kind === 'list' && stage.candidates.length === 0;
  const { onSkip } = props;
  useEffect(() => {
    if (empty) onSkip();
  }, [empty, onSkip]);
  if (empty) return null;

  const body = (() => {
    switch (stage.kind) {
      case 'looking':
        return (
          <View style={styles.looking} testID="recovery-looking">
            <GuardianMark size="lg" mood="scan" decorative />
            <AppText variant="title-2" accessibilityRole="header" style={styles.centred}>
              {text.lookingTitle}
            </AppText>
            <AppText color="secondary" style={styles.centred}>
              {text.lookingBody}
            </AppText>
            <View style={styles.rows}>
              <CheckRow label={text.lookingRow} state="loading" testID="recovery-looking-row" />
            </View>
            <ProgressLine
              phase={props.phase}
              words={text.looking}
              align="center"
              actions={[
                { label: text.keepWaiting, onPress: props.onKeepWaiting },
                { label: text.later, onPress: props.onLater },
              ]}
            />
          </View>
        );
      case 'list':
        return (
          <View style={styles.block}>
            <AppText variant="callout" color="secondary">
              {text.body}
            </AppText>
            {stage.candidates.map((candidate) => {
              const confirmed = stage.verified.includes(candidate.id);
              const busy = stage.verifying !== null;
              return (
                <View key={candidate.id} style={styles.card} testID={`candidate-${candidate.id}`}>
                  <View style={styles.head}>
                    <View style={styles.name}>
                      <AppText variant="headline">{displayVaultName(candidate.name)}</AppText>
                      <AppText variant="caption" color="secondary">
                        {candidate.network}
                      </AppText>
                    </View>
                    <RoleChip role={candidate.role} testID={`role-${candidate.id}`} />
                  </View>
                  {stage.full?.id === candidate.id ? (
                    <Banner
                      variant="warning"
                      title={text.walletsFullTitle}
                      message={text.walletsFullBody(stage.full.max)}
                      actionLabel={text.chooseRemove}
                      onAction={props.onChooseRemove}
                      testID={`full-${candidate.id}`}
                    />
                  ) : null}
                  {confirmed ? (
                    <AppText variant="callout" style={styles.success}>
                      {text.verified}
                    </AppText>
                  ) : (
                    <>
                      {stage.verifying === candidate.id ? (
                        <AppText variant="callout" color="secondary">
                          {text.verifying}
                        </AppText>
                      ) : null}
                      <View style={styles.actions}>
                        <Button
                          label={text.verify}
                          variant="primary"
                          size="md"
                          width="fill"
                          state={busy ? 'disabled' : 'default'}
                          onPress={() => {
                            props.onVerify(candidate.id);
                          }}
                        />
                        <Button
                          label={text.notMine}
                          variant="ghost"
                          size="md"
                          width="fill"
                          state={busy ? 'disabled' : 'default'}
                          onPress={() => {
                            props.onNotMine(candidate.id);
                          }}
                        />
                      </View>
                    </>
                  )}
                </View>
              );
            })}
            <Button
              label={text.done}
              variant="primary"
              size="lg"
              width="full"
              onPress={props.onDone}
            />
          </View>
        );
      case 'error':
        return (
          <View style={styles.block}>
            <EmptyState
              mood="warn"
              title={text.error}
              body=""
              actionLabel={text.tryAgain}
              onAction={props.onRetry}
            />
            <Button
              label={text.later}
              variant="ghost"
              size="lg"
              width="full"
              onPress={props.onLater}
            />
          </View>
        );
      case 'offline':
        return (
          <EmptyState
            mood="sleep"
            title={text.offlineTitle}
            body={text.offlineBody}
            actionLabel={text.later}
            onAction={props.onLater}
          />
        );
    }
  })();
  return (
    <Screen padded title={text.title} onBack={props.onLater}>
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  success: { color: theme.color.status.safe },
  block: { gap: theme.space['4'] },
  looking: { alignItems: 'center', gap: theme.space['4'], paddingTop: theme.space['8'] },
  centred: { textAlign: 'center' },
  rows: { alignSelf: 'stretch' },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    gap: theme.space['3'],
    padding: theme.space['4'],
  },
  head: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  name: { flex: 1, gap: theme.space['1'] },
  actions: { flexDirection: 'row', gap: theme.space['2'] },
});
