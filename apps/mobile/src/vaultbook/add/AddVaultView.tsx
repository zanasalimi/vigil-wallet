import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { PermissionState } from '../../components/PermissionState';
import { ProgressLine } from '../../components/ProgressLine';
import type { SlowOpPhase } from '../../components/slowOp';
import { vaultActionCopy } from '../../copy/vaultActions';
import type { CameraPermission } from '../../pairing/camera';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { RecoveryView, type RecoveryStage } from '../actions/RecoveryView';
import type { LocatorRefusal } from '../locator';

const text = vaultActionCopy.addVault;

export type AddVaultStage =
  | { kind: 'scan' }
  | { kind: 'checking' }
  | { kind: 'refused'; reason: LocatorRefusal }
  | { kind: 'none' }
  | { kind: 'offline' }
  | Extract<RecoveryStage, { kind: 'list' }>;

export interface AddVaultViewProps {
  stage: AddVaultStage;
  phase: SlowOpPhase;
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  /** Every text the camera or the clipboard delivers; the screen decides whether it is a code. */
  onText: (text: string) => void;
  readText: () => Promise<string>;
  onScanAgain: () => void;
  onVerify: (id: string) => void;
  /** Opens the list of wallets to remove one when the list is full. */
  onChooseRemove: () => void;
  onNotMine: (id: string) => void;
  onFinish: () => void;
  onKeepWaiting: () => void;
  onBack: () => void;
}

/** The new phone's side of Move to a new phone: read the code, then let this wallet's keys decide. */
export function AddVaultView(props: AddVaultViewProps) {
  const { stage } = props;
  if (stage.kind === 'list') {
    return (
      <RecoveryView
        stage={stage}
        phase={props.phase}
        onVerify={props.onVerify}
        onNotMine={props.onNotMine}
        onChooseRemove={props.onChooseRemove}
        onDone={props.onFinish}
        onLater={props.onFinish}
        onRetry={props.onScanAgain}
        onKeepWaiting={props.onKeepWaiting}
        onSkip={props.onScanAgain}
      />
    );
  }
  const paste = (
    <Button
      label={text.paste}
      variant="ghost"
      width="full"
      onPress={() => {
        void props.readText().then(props.onText);
      }}
    />
  );
  const message =
    stage.kind === 'refused'
      ? text.refused[stage.reason]
      : stage.kind === 'none'
        ? text.none
        : stage.kind === 'offline'
          ? text.offline
          : null;
  return (
    <Screen title={text.title} onBack={props.onBack}>
      <ScreenScroll>
        {stage.kind === 'scan' ? (
          props.permission === 'granted' ? (
            <View style={styles.box}>
              <View style={styles.camera}>{props.renderCamera(props.onText)}</View>
              <AppText variant="headline" style={styles.center}>
                {text.hint}
              </AppText>
              <AppText variant="callout" color="secondary" style={styles.center}>
                {text.note}
              </AppText>
              {paste}
            </View>
          ) : (
            <View style={styles.box}>
              <PermissionState
                variant={props.permission === 'denied' ? 'camera-denied' : 'camera-undetermined'}
                onAction={props.onRequestPermission}
              />
              {paste}
            </View>
          )
        ) : null}
        {stage.kind === 'checking' ? (
          <View style={styles.box}>
            <AppText variant="headline" style={styles.center}>
              {text.checking}
            </AppText>
            <ProgressLine phase={props.phase} words={text.checking} align="center" />
          </View>
        ) : null}
        {message === null ? null : (
          <View style={styles.box} testID="add-vault-result">
            <AppText variant="headline" style={styles.center}>
              {message}
            </AppText>
            <Button label={text.again} width="full" onPress={props.onScanAgain} />
          </View>
        )}
      </ScreenScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  box: { gap: theme.space['3'] },
  camera: {
    aspectRatio: 1,
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
  },
  center: { textAlign: 'center' },
});
