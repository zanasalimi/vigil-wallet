import { useEffect, useState } from 'react';
import { AppState, BackHandler, StyleSheet, View } from 'react-native';

import type { DeviceIntegrity, IntegritySignal } from '../../modules/signer';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { Icon } from '../components/Icon';
import { ProgressLine } from '../components/ProgressLine';
import { Sheet } from '../components/Sheet';
import { useSlowOp } from '../components/useSlowOp';
import { componentCopy } from '../copy/components';
import { lockCopy } from '../copy/lock';
import { StepLayout } from '../onboarding/StepLayout';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import { useSecureScreen } from './useSecureScreen';

export interface NoScreenLockProps {
  openSettings: () => void;
  /** True once the phone has a screen lock. */
  check: () => boolean;
  onResolved: () => void;
}

/** The phone has no screen lock, so keys cannot be kept behind it. It continues by itself once one is set. */
export function NoScreenLock({ openSettings, check, onResolved }: NoScreenLockProps) {
  const [still, setStill] = useState(false);
  const copy = lockCopy.noScreenLock;

  function recheck(showError: boolean) {
    if (check()) onResolved();
    else if (showError) setStill(true);
  }

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') recheck(false);
    });
    return () => {
      subscription.remove();
    };
  });

  return (
    <StepLayout
      align="center"
      testID="no-screen-lock"
      mark={<GuardianMark size="lg" mood="sleep" decorative />}
      title={copy.title}
      body={copy.body}
      actions={
        <>
          {still ? (
            <AppText color="secondary" style={styles.center} testID="no-screen-lock-error">
              {copy.stillNone}
            </AppText>
          ) : null}
          <Announce message={still ? copy.stillNone : null} />
          <Button label={copy.openSettings} testID="open-settings" onPress={openSettings} />
          <Button
            label={copy.recheck}
            variant="ghost"
            testID="recheck-screen-lock"
            onPress={() => {
              recheck(true);
            }}
          />
        </>
      }
    />
  );
}

export interface SigningUnavailableProps {
  onRetry: () => void;
}

/** Secure key storage is missing. There is no way to carry on without it. */
export function SigningUnavailable({ onRetry }: SigningUnavailableProps) {
  const [learn, setLearn] = useState(false);
  const copy = lockCopy.unavailable;
  return (
    <>
      <StepLayout
        align="center"
        testID="shell-unavailable"
        mark={<GuardianMark size="lg" mood="sleep" decorative />}
        title={copy.title}
        body={copy.body}
        actions={
          <>
            <Button label={copy.retry} testID="unavailable-retry" onPress={onRetry} />
            <Button
              label={copy.learn}
              variant="ghost"
              testID="unavailable-learn"
              onPress={() => {
                setLearn(true);
              }}
            />
          </>
        }
      />
      <Sheet
        visible={learn}
        title={copy.learn}
        onDismiss={() => {
          setLearn(false);
        }}
      >
        <AppText color="secondary">{copy.learnBody}</AppText>
      </Sheet>
    </>
  );
}

export interface WalletUnreadableProps {
  /** Resolves when the attempt has finished; a retry that fails shows this screen again. */
  onRetry: () => Promise<void>;
  onRestore: () => void;
}

/** The sealed data did not open. The keys are safe; retrying is always allowed. */
export function WalletUnreadable({ onRetry, onRestore }: WalletUnreadableProps) {
  const [retrying, setRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowOp({ running: retrying, attempt });
  const copy = lockCopy.unreadable;

  async function retry() {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <StepLayout
      align="center"
      testID="shell-unreadable"
      mark={<GuardianMark size="lg" mood="warn" decorative />}
      title={copy.title}
      body={copy.body}
      actions={
        <>
          {retrying ? (
            <ProgressLine
              phase={slow}
              words={copy.opening}
              stuckWords={copy.openingStuck}
              actions={[
                {
                  label: copy.retry,
                  onPress: () => {
                    setAttempt((count) => count + 1);
                  },
                },
                { label: copy.restore, onPress: onRestore },
              ]}
              testID="unreadable-slow"
            />
          ) : null}
          <Button
            label={copy.retry}
            state={retrying ? 'loading' : 'default'}
            testID="unreadable-retry"
            onPress={() => {
              void retry();
            }}
          />
          <Button
            label={copy.restore}
            variant="ghost"
            testID="unreadable-restore"
            onPress={onRestore}
          />
        </>
      }
    />
  );
}

export type DeviceNoticeKind = 'compromised' | 'tampered';

const maxFindings = 3;

/** What to tell the person, in words and never paths: at most three findings. */
export function findingsFor(kind: DeviceNoticeKind, signals: readonly IntegritySignal[]): string[] {
  if (kind === 'tampered') return [lockCopy.deviceWarning.tamperedFinding];
  const distinct = [...new Set(signals.map((signal) => lockCopy.deviceWarning.findings[signal]))];
  return distinct.slice(0, maxFindings);
}

/** Which warning, if any, a device reading calls for. A tampered app is the more serious. */
export function deviceNoticeFor(integrity: DeviceIntegrity): DeviceNoticeKind | null {
  if (integrity.app === 'tampered') return 'tampered';
  if (integrity.device === 'compromised') return 'compromised';
  return null;
}

export interface DeviceWarningProps {
  vault: Pick<Vault, 'setScreenSecure'>;
  kind: DeviceNoticeKind;
  signals: readonly IntegritySignal[];
  /** "I understand", and Android Back: both carry on to where the person was going. */
  onContinue: () => void;
}

/**
 * Shown once for each set of signals, before the password field and before setup. It never blocks:
 * the first button is always enabled and Back on Android skips it. The permanent form is a banner.
 */
export function DeviceWarning({ vault, kind, signals, onContinue }: DeviceWarningProps) {
  useSecureScreen(vault);
  const [safety, setSafety] = useState(false);
  const copy = lockCopy.deviceWarning;
  const findings = findingsFor(kind, signals);

  useEffect(() => {
    haptic('warning');
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onContinue();
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, [onContinue]);

  const title = kind === 'tampered' ? copy.tamperedTitle : copy.compromisedTitle;
  const body = kind === 'tampered' ? copy.tamperedBody : copy.compromisedBody;
  return (
    <>
      <StepLayout
        testID="device-warning"
        mark={<GuardianMark size="lg" mood="warn" decorative />}
        title={title}
        body={body}
        actions={
          <>
            <Button label={copy.understand} testID="device-understand" onPress={onContinue} />
            <Button
              label={copy.howToStaySafe}
              variant="ghost"
              testID="device-safety"
              onPress={() => {
                setSafety(true);
              }}
            />
          </>
        }
      >
        <Announce message={`${title}. ${body}`} />
        <View style={styles.findings} accessibilityLabel={copy.findingsTitle}>
          {findings.map((line) => (
            <View key={line} style={styles.finding}>
              <Icon name="alert" size={theme.size['icon-sm']} color={theme.color.status.warning} />
              <AppText variant="callout" color="secondary" style={styles.findingText}>
                {line}
              </AppText>
            </View>
          ))}
        </View>
      </StepLayout>
      <Sheet
        visible={safety}
        title={copy.howToStaySafe}
        onDismiss={() => {
          setSafety(false);
        }}
        actions={
          <Button
            label={componentCopy.close}
            variant="secondary"
            onPress={() => {
              setSafety(false);
            }}
          />
        }
      >
        <View style={styles.tips}>
          {copy.tips.map((tip) => (
            <AppText key={tip} color="secondary">
              {tip}
            </AppText>
          ))}
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  findings: { gap: theme.space['2.5'], marginTop: theme.space['2'] },
  finding: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2.5'] },
  findingText: { flex: 1 },
  tips: { gap: theme.space['3'] },
});
