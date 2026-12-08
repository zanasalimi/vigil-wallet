import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { PairRole } from '../../modules/signer';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { copy } from '../copy/copy';
import { Screen } from '../screens/Screen';
import { theme } from '../theme';
import type { PairingState } from './controller';
import { FrameQr } from './FrameQr';
import { failureCopy, groupDigits, stepTitle } from './present';

export type CameraPermission = 'undetermined' | 'granted' | 'denied';

export interface PairingViewProps {
  role: PairRole;
  state: PairingState;
  permission: CameraPermission;
  /** True while no network source answers. Pairing itself needs none; the vault check does. */
  offline: boolean;
  onRequestPermission: () => void;
  onOpenSettings: () => void;
  onNext: () => void;
  /** One scanned text from the camera. */
  onCode: (text: string) => void;
  onPaste: () => void;
  onConfirm: (matches: boolean) => void;
  onFinish: () => void;
  onRetry: () => void;
  onCancel: () => void;
  onClose: () => void;
  /** The live preview; the route supplies the camera so this view stays testable. */
  renderCamera: (onCode: (data: string) => void) => ReactNode;
}

export function PairingView(props: PairingViewProps) {
  const { role, state, offline } = props;
  const title = role === 'main' ? copy.pairing.ownerTitle : copy.pairing.guardianTitle;
  return (
    <Screen title={title} onBack={props.onCancel}>
      {offline && state.kind !== 'starting' ? (
        <View style={styles.banner}>
          <Banner
            variant="info"
            title={copy.pairing.offlineTitle}
            message={copy.pairing.offlineBody}
            testID="pair-offline"
          />
        </View>
      ) : null}
      <Body {...props} />
    </Screen>
  );
}

function Body(props: PairingViewProps) {
  const { role, state } = props;
  switch (state.kind) {
    case 'starting':
      return (
        <EmptyState
          mood="scan"
          title={copy.pairing.starting}
          body={copy.pairing.startingBody}
          testID="pair-starting"
        />
      );
    case 'show':
      return (
        <ScrollView contentContainerStyle={styles.content} testID="pair-show">
          <AppText variant="title-1" accessibilityRole="header">
            {stepTitle(role, state)}
          </AppText>
          <AppText color="secondary">
            {state.step === 'commit' ? copy.pairing.showCommitBody : copy.pairing.showReplyBody}
          </AppText>
          <FrameQr parts={state.parts} />
          <Button
            label={copy.pairing.next}
            width="full"
            onPress={props.onNext}
            testID="pair-next"
          />
        </ScrollView>
      );
    case 'scan':
      return <Scan {...props} state={state} />;
    case 'compare':
      return (
        <ScrollView contentContainerStyle={styles.content} testID="pair-compare">
          <AppText variant="title-1" accessibilityRole="header">
            {copy.pairing.compareTitle}
          </AppText>
          <AppText color="secondary">{copy.pairing.compareBody}</AppText>
          <AppText
            variant="display-lg"
            style={styles.digits}
            accessibilityLabel={copy.pairing.codeLabel(state.code)}
            testID="pair-code"
          >
            {groupDigits(state.code)}
          </AppText>
          {state.parts.length > 0 ? (
            <>
              <AppText color="secondary">{copy.pairing.showRevealBody}</AppText>
              <FrameQr parts={state.parts} />
            </>
          ) : null}
          <Button
            label={copy.pairing.matches}
            variant="confirm"
            width="full"
            onPress={() => {
              props.onConfirm(true);
            }}
            testID="pair-matches"
          />
          <Button
            label={copy.pairing.differs}
            variant="destructive-soft"
            width="full"
            onPress={() => {
              props.onConfirm(false);
            }}
            testID="pair-differs"
          />
        </ScrollView>
      );
    case 'plan':
      return (
        <ScrollView contentContainerStyle={styles.content} testID="pair-plan">
          <AppText variant="title-1" accessibilityRole="header">
            {copy.pairing.planTitle}
          </AppText>
          <AppText color="secondary">{copy.pairing.planBody}</AppText>
          <FrameQr parts={state.parts} />
          <Button
            label={copy.pairing.guardianJoined}
            width="full"
            onPress={props.onFinish}
            testID="pair-finish"
          />
        </ScrollView>
      );
    case 'done':
      return (
        <View style={styles.centered}>
          <EmptyState
            mood="ok"
            title={copy.pairing.joinedTitle}
            body={copy.pairing.joinedBody}
            testID="pair-done"
          />
          <Button
            label={copy.pairing.close}
            width="full"
            onPress={props.onClose}
            testID="pair-close"
          />
        </View>
      );
    case 'mismatch':
      return (
        <View style={styles.centered}>
          <EmptyState
            icon="warning"
            title={copy.pairing.mismatchTitle}
            body={copy.pairing.mismatchBody}
            testID="pair-mismatch"
          />
          <Button
            label={copy.pairing.tryAgain}
            width="full"
            onPress={props.onRetry}
            testID="pair-retry"
          />
        </View>
      );
    case 'failed': {
      const text = failureCopy(state.reason);
      return (
        <View style={styles.centered}>
          <EmptyState icon="warning" title={text.title} body={text.body} testID="pair-failed" />
          <Button
            label={copy.pairing.tryAgain}
            width="full"
            onPress={props.onRetry}
            testID="pair-retry"
          />
        </View>
      );
    }
    case 'cancelled':
      return (
        <View style={styles.centered}>
          <EmptyState
            icon="info"
            title={copy.pairing.cancelledTitle}
            body={copy.pairing.cancelledBody}
            testID="pair-cancelled"
          />
          <Button
            label={copy.pairing.close}
            variant="secondary"
            width="full"
            onPress={props.onClose}
            testID="pair-close"
          />
        </View>
      );
  }
}

function Scan(props: PairingViewProps & { state: Extract<PairingState, { kind: 'scan' }> }) {
  const { state, permission } = props;
  const paste = (
    <Button
      label={copy.pairing.paste}
      variant="secondary"
      width="full"
      onPress={props.onPaste}
      testID="pair-paste"
    />
  );
  if (permission === 'granted') {
    return (
      <View style={styles.fill} testID="pair-scan">
        <AppText variant="title-1" accessibilityRole="header" style={styles.scanTitle}>
          {stepTitle(props.role, state)}
        </AppText>
        <View style={styles.camera}>{props.renderCamera(props.onCode)}</View>
        <AppText
          color="secondary"
          style={styles.hint}
          accessibilityLiveRegion="polite"
          testID="pair-scan-hint"
        >
          {state.total > 0
            ? copy.pairing.scanProgress(state.have, state.total)
            : copy.pairing.scanHint}
        </AppText>
        <View style={styles.pasteRow}>{paste}</View>
      </View>
    );
  }
  return (
    <View style={styles.centered} testID="pair-scan">
      {permission === 'denied' ? (
        <EmptyState
          icon="camera"
          title={copy.pairing.cameraDeniedTitle}
          body={copy.pairing.cameraDeniedBody}
          actionLabel={copy.pairing.openSettings}
          onAction={props.onOpenSettings}
        />
      ) : (
        <EmptyState
          icon="camera"
          title={stepTitle(props.role, state)}
          body={copy.pairing.scanHint}
          actionLabel={copy.pairing.cameraAsk}
          onAction={props.onRequestPermission}
        />
      )}
      {paste}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  banner: { paddingHorizontal: theme.space['screen-gutter'], paddingBottom: theme.space['3'] },
  content: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    gap: theme.space['4'],
    padding: theme.space['screen-gutter'],
  },
  digits: { textAlign: 'center' },
  scanTitle: { paddingHorizontal: theme.space['screen-gutter'] },
  camera: {
    flex: 1,
    margin: theme.space['screen-gutter'],
    borderRadius: theme.radius.md,
    overflow: 'hidden',
  },
  hint: { textAlign: 'center', paddingHorizontal: theme.space['screen-gutter'] },
  pasteRow: { padding: theme.space['screen-gutter'] },
});
