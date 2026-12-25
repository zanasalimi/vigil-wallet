import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { CheckRow, type CheckState } from '../../components/CheckRow';
import { EmptyState } from '../../components/EmptyState';
import { ProgressLine } from '../../components/ProgressLine';
import type { SlowOpPhase } from '../../components/slowOp';
import { vaultActionCopy } from '../../copy/vaultActions';
import type { CameraPermission } from '../../pairing/camera';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { ScanStage } from './ScanStage';

const text = vaultActionCopy.restore;

export type RestoreStage =
  | { kind: 'words'; problem?: 'guarding-active' | 'failed' }
  | { kind: 'scan' }
  | { kind: 'checking'; found: CheckState; key: CheckState; listed: CheckState }
  | { kind: 'done'; ownerName: string }
  | { kind: 'declined'; ownerName: string }
  | { kind: 'full' }
  | { kind: 'offline' }
  | { kind: 'invalid' };

export interface RestoreViewProps {
  stage: RestoreStage;
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  onParts: (parts: readonly string[]) => void;
  readText: () => Promise<string>;
  /** The most vaults one phone guards, from the core. */
  maxGuarded: number;
  phase: SlowOpPhase;
  onWords: () => void;
  onRetry: () => void;
  onScanAgain: () => void;
  onJoinNew: () => void;
  onKeepWaiting: () => void;
  onCancel: () => void;
  onClose: () => void;
}

/** Guarding again on a new phone: the words, the vault code, then the three checks. */
export function RestoreView(props: RestoreViewProps) {
  const { stage } = props;
  const body = (() => {
    switch (stage.kind) {
      case 'words':
        return (
          <View style={styles.block}>
            <AppText variant="title-1" accessibilityRole="header">
              {text.wordsTitle}
            </AppText>
            <AppText variant="callout" color="secondary">
              {text.wordsBody}
            </AppText>
            {stage.problem === undefined ? null : (
              <AppText variant="callout" style={styles.danger} accessibilityRole="alert">
                {stage.problem === 'guarding-active' ? text.wordsGuardingActive : text.wordsFailed}
              </AppText>
            )}
            <Button
              label={text.wordsAction}
              variant="primary"
              size="lg"
              width="full"
              onPress={props.onWords}
            />
          </View>
        );
      case 'scan':
        return (
          // A pasted request runs to several lines and the field grows with it, so the page
          // scrolls to keep the Use text button reachable.
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            testID="restore-scan-page"
          >
            <ScanStage
              permission={props.permission}
              onRequestPermission={props.onRequestPermission}
              renderCamera={props.renderCamera}
              onParts={props.onParts}
              readText={props.readText}
              testID="restore-scan"
              hint={text.scanHint}
              note={text.scanBodyUnnamed}
            />
          </ScrollView>
        );
      case 'checking':
        return (
          <View style={styles.block}>
            <AppText variant="title-2" accessibilityRole="header">
              {text.checking}
            </AppText>
            <CheckRow label={text.checkVault} state={stage.found} />
            <CheckRow label={text.checkKey} state={stage.key} />
            <CheckRow label={text.checkListed} state={stage.listed} />
            <ProgressLine
              phase={props.phase}
              words={text.checkingWords}
              actions={[
                { label: text.keepWaiting, onPress: props.onKeepWaiting },
                { label: text.cancel, onPress: props.onCancel },
              ]}
            />
          </View>
        );
      case 'done':
        return (
          <EmptyState
            mood="ok"
            title={text.done(stage.ownerName)}
            body={text.doneBody}
            actionLabel={text.doneAction}
            onAction={props.onClose}
          />
        );
      case 'declined':
        return (
          <View style={styles.block}>
            <EmptyState
              mood="warn"
              title={text.declinedTitle(stage.ownerName)}
              body={text.declinedBody}
            />
            <Button
              label={text.joinNew}
              variant="primary"
              size="lg"
              width="full"
              onPress={props.onJoinNew}
            />
            <Button
              label={text.scanAgain}
              variant="secondary"
              size="lg"
              width="full"
              onPress={props.onScanAgain}
            />
          </View>
        );
      case 'full':
        return (
          <View style={styles.block}>
            <EmptyState
              mood="warn"
              title={text.fullTitle(String(props.maxGuarded))}
              body={text.fullBody}
            />
            <Button
              label={text.scanAgain}
              variant="secondary"
              size="lg"
              width="full"
              onPress={props.onScanAgain}
            />
          </View>
        );
      case 'offline':
        return (
          <EmptyState
            mood="sleep"
            title={text.offlineTitle}
            body={text.offlineBody}
            actionLabel={text.tryAgain}
            onAction={props.onRetry}
          />
        );
      case 'invalid':
        return (
          <EmptyState
            mood="warn"
            title={text.invalid}
            body=""
            actionLabel={text.scanAgain}
            onAction={props.onScanAgain}
          />
        );
    }
  })();
  return (
    <Screen padded title={text.title} onBack={props.onClose}>
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  danger: { color: theme.color.status.danger },
  block: { gap: theme.space['4'] },
});
