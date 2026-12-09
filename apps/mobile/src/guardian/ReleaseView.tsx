import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { copy } from '../copy/copy';
import { FrameQr } from '../pairing/FrameQr';
import { FrameScan, type FrameScanProps } from '../pairing/FrameScan';
import { Screen } from '../screens/Screen';
import { theme } from '../theme';
import { releaseFailureText } from '../vaults/releaseNotice';
import type { GuardianReleaseFailure, GuardianReleaseState } from './release';

/** Ends where scanning again cannot help: the cause is on this phone or in its pairing. */
const final: readonly GuardianReleaseFailure[] = ['unavailable', 'locked', 'blocked'];

export interface GuardianReleaseViewProps extends Omit<
  FrameScanProps,
  'title' | 'onFrame' | 'testID'
> {
  state: GuardianReleaseState;
  offline: boolean;
  onRequest: (parts: string[]) => void;
  onApprove: () => void;
  onDecline: () => void;
  onShareFrames: (text: string) => void;
  /** Goes back to scanning after a refusal. */
  onReset: () => void;
  onClose: () => void;
}

/** The guardian phone's side of a withdrawal both phones sign. */
export function GuardianReleaseView(props: GuardianReleaseViewProps) {
  return (
    <Screen title={copy.release.guardianTitle} onBack={props.onClose}>
      {props.offline ? (
        <View style={styles.banner}>
          <Banner
            variant="info"
            title={copy.pairing.offlineTitle}
            message={copy.release.failure.offline}
            testID="guardian-release-offline"
          />
        </View>
      ) : null}
      <Body {...props} />
    </Screen>
  );
}

function Body(props: GuardianReleaseViewProps): ReactNode {
  const text = copy.release;
  const { stage } = props.state;
  switch (stage.kind) {
    case 'idle':
      return (
        <ScrollView contentContainerStyle={styles.content} testID="guardian-release-scan">
          <AppText variant="title-1" accessibilityRole="header">
            {text.guardianScanTitle}
          </AppText>
          <AppText color="secondary">{text.guardianScanBody}</AppText>
          <View style={styles.scan}>
            <FrameScan
              title={text.guardianScanTitle}
              permission={props.permission}
              onRequestPermission={props.onRequestPermission}
              onOpenSettings={props.onOpenSettings}
              renderCamera={props.renderCamera}
              readText={props.readText}
              onFrame={props.onRequest}
              testID="guardian-release-frame"
            />
          </View>
        </ScrollView>
      );
    case 'checking':
      return (
        <View style={styles.centered}>
          <EmptyState
            mood="scan"
            title={text.checkingTitle}
            body={text.checkingBody}
            testID="guardian-release-checking"
          />
        </View>
      );
    case 'review':
      return (
        <ScrollView contentContainerStyle={styles.content} testID="guardian-release-review">
          <AppText variant="title-1" accessibilityRole="header">
            {stage.replacement === undefined ? text.reviewTitle : text.replacementTitle}
          </AppText>
          <AppText color="secondary">
            {stage.replacement === undefined
              ? text.reviewBody(stage.peerLabel)
              : text.replacementBody(stage.peerLabel)}
          </AppText>
          {stage.replacement === undefined ? null : (
            <>
              <AppText variant="footnote" color="secondary">
                {text.replacementWho}
              </AppText>
              <AppText variant="callout" testID="guardian-release-new-guardian">
                {stage.replacement.newGuardian}
              </AppText>
            </>
          )}
          <AppText variant="footnote" color="secondary">
            {text.reviewFingerprint}
          </AppText>
          <AppText variant="callout" testID="guardian-release-hash">
            {stage.hash}
          </AppText>
          <Button
            label={stage.replacement === undefined ? text.approve : text.replacementApprove}
            width="full"
            onPress={props.onApprove}
            testID="guardian-release-approve"
          />
          <Button
            label={text.decline}
            variant="secondary"
            width="full"
            onPress={props.onDecline}
            testID="guardian-release-decline"
          />
        </ScrollView>
      );
    case 'signing':
      return (
        <View style={styles.centered}>
          <EmptyState
            mood="scan"
            title={text.guardianSigningTitle}
            body={text.guardianSigningBody}
            testID="guardian-release-signing"
          />
        </View>
      );
    case 'answered':
      return (
        <ScrollView contentContainerStyle={styles.content} testID="guardian-release-answered">
          <AppText variant="title-1" accessibilityRole="header">
            {text.answeredTitle}
          </AppText>
          <AppText color="secondary">{text.answeredBody}</AppText>
          <FrameQr parts={stage.parts} onShare={props.onShareFrames} />
          <Button
            label={text.done}
            width="full"
            onPress={props.onClose}
            testID="guardian-release-done"
          />
        </ScrollView>
      );
    case 'declined':
      return (
        <View style={styles.centered}>
          <EmptyState
            icon="info"
            title={text.declinedTitle}
            body={text.declinedBody}
            testID="guardian-release-declined"
          />
          <Button
            label={text.close}
            variant="secondary"
            width="full"
            onPress={props.onClose}
            testID="guardian-release-close"
          />
        </View>
      );
    case 'failed': {
      const retry = !final.includes(stage.reason);
      return (
        <View style={styles.centered}>
          <EmptyState
            icon="warning"
            title={stage.reason === 'expired' ? text.expiredTitle : text.failedTitle}
            body={releaseFailureText(stage.reason)}
            testID="guardian-release-failed"
          />
          {stage.reasons === undefined ? null : (
            <AppText variant="footnote" color="secondary">
              {stage.reasons.join(' ')}
            </AppText>
          )}
          <Button
            label={retry ? text.tryAgain : text.close}
            width="full"
            onPress={retry ? props.onReset : props.onClose}
            testID={retry ? 'guardian-release-again' : 'guardian-release-close'}
          />
        </View>
      );
    }
  }
}

const styles = StyleSheet.create({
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
  scan: { height: theme.size['qr-code'] },
});
