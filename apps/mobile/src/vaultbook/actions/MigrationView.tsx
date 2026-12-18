import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { GuardianMark } from '../../components/GuardianMark';
import { ProgressLine } from '../../components/ProgressLine';
import type { SlowOpPhase } from '../../components/slowOp';
import { vaultActionCopy } from '../../copy/vaultActions';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';

const text = vaultActionCopy.migration;

export type MigrationBackup = 'wallet' | 'guardian';

export type MigrationStage =
  | { kind: 'intro' }
  | { kind: 'working' }
  | { kind: 'backup'; which: MigrationBackup }
  | { kind: 'done'; missing: { wallet: boolean; guardian: boolean } }
  | { kind: 'error' }
  | { kind: 'offline' };

export interface MigrationViewProps {
  stage: MigrationStage;
  phase: SlowOpPhase;
  onContinue: () => void;
  onBackUp: (which: MigrationBackup) => void;
  /** Called after the warning, so a backup is never skipped silently. */
  onDefer: (which: MigrationBackup) => void;
  onKeepWaiting: () => void;
  onRetry: () => void;
  onOpen: () => void;
}

/** Shown once after the update on a phone that only guarded vaults before. */
export function MigrationView(props: MigrationViewProps) {
  const { stage } = props;
  const [warning, setWarning] = useState<MigrationBackup | null>(null);

  const body = (() => {
    switch (stage.kind) {
      case 'intro':
      case 'offline':
        return (
          <View style={styles.block}>
            <View style={styles.mark}>
              <GuardianMark size="lg" mood="happy" decorative />
            </View>
            <AppText variant="title-1" accessibilityRole="header" style={styles.center}>
              {text.title}
            </AppText>
            <AppText variant="callout" color="secondary" style={styles.center}>
              {text.body}
            </AppText>
            {stage.kind === 'offline' ? (
              <AppText variant="callout" color="secondary" style={styles.center}>
                {text.offline}
              </AppText>
            ) : null}
            <Button
              label="Continue"
              variant="primary"
              size="lg"
              width="full"
              state={stage.kind === 'offline' ? 'disabled' : 'default'}
              onPress={props.onContinue}
            />
          </View>
        );
      case 'working':
        return (
          <View style={styles.block}>
            <AppText variant="title-2" accessibilityRole="header">
              {text.title}
            </AppText>
            <ProgressLine
              phase={props.phase}
              words={text.updating}
              stuckWords={text.stuck}
              actions={[{ label: text.keepWaiting, onPress: props.onKeepWaiting }]}
            />
          </View>
        );
      case 'backup': {
        const wallet = stage.which === 'wallet';
        return (
          <View style={styles.block}>
            <AppText variant="subhead" color="secondary">
              {text.stepOf(wallet ? 1 : 2, 2)}
            </AppText>
            <AppText variant="title-1" accessibilityRole="header">
              {wallet ? text.walletTitle : text.guardianTitle}
            </AppText>
            <AppText variant="callout" color="secondary">
              {wallet ? text.walletBody : text.guardianBody}
            </AppText>
            {warning === stage.which ? (
              <View style={styles.block}>
                <AppText variant="callout" style={styles.danger} accessibilityRole="alert">
                  {wallet ? text.laterWalletWarning : text.laterWarning}
                </AppText>
                <Button
                  label={text.laterConfirm}
                  variant="destructive-soft"
                  size="lg"
                  width="full"
                  onPress={() => {
                    setWarning(null);
                    props.onDefer(stage.which);
                  }}
                />
              </View>
            ) : null}
            <Button
              label={text.backUp}
              variant="primary"
              size="lg"
              width="full"
              onPress={() => {
                props.onBackUp(stage.which);
              }}
            />
            {warning === stage.which ? null : (
              <Button
                label={text.later}
                variant="ghost"
                size="lg"
                width="full"
                onPress={() => {
                  setWarning(stage.which);
                }}
              />
            )}
          </View>
        );
      }
      case 'done':
        return (
          <View style={styles.block}>
            <EmptyState mood="ok" title={text.allSet} body={text.allSetBody} />
            {stage.missing.wallet ? (
              <View style={styles.missing}>
                <AppText variant="callout">{text.walletTitle}</AppText>
                <AppText variant="callout" style={styles.warning}>
                  {text.notBackedUp}
                </AppText>
              </View>
            ) : null}
            {stage.missing.guardian ? (
              <View style={styles.missing}>
                <AppText variant="callout">{text.guardianTitle}</AppText>
                <AppText variant="callout" style={styles.warning}>
                  {text.notBackedUp}
                </AppText>
              </View>
            ) : null}
            <Button
              label={text.open}
              variant="primary"
              size="lg"
              width="full"
              onPress={props.onOpen}
            />
          </View>
        );
      case 'error':
        return (
          <EmptyState
            mood="warn"
            title={text.error}
            body=""
            actionLabel={text.tryAgain}
            onAction={props.onRetry}
          />
        );
    }
  })();
  // The step cannot be left, so there is no bar title and no back control.
  return <Screen padded>{body}</Screen>;
}

const styles = StyleSheet.create({
  warning: { color: theme.color.status.warning },
  danger: { color: theme.color.status.danger },
  block: { gap: theme.space['4'] },
  center: { textAlign: 'center' },
  mark: { alignItems: 'center' },
  missing: { gap: theme.space['1'] },
});
