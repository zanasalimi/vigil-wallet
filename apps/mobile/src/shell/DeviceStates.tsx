import { useEffect, useState } from 'react';
import { AppState, BackHandler, Platform, StyleSheet, View } from 'react-native';

import type { DeviceIntegrity, IntegritySignal } from '../../modules/signer';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { Disclosure } from '../components/Disclosure';
import { Icon } from '../components/Icon';
import { IconPlate } from '../components/IconPlate';
import { MorphButton } from '../components/MorphButton';
import { NumberedSteps } from '../components/NumberedSteps';
import { Sheet } from '../components/Sheet';
import { useMorphAction } from '../components/useMorphAction';
import { componentCopy } from '../copy/components';
import { lockCopy } from '../copy/lock';
import { useLayout } from '../layout/useLayout';
import { useEyesSize, useOnboardingMetrics } from '../onboarding/metrics';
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

// How long "Checking" shows, so a check that answers at once still reads as one.
const checkingMs = 900;
// The found state stays visible this long before the flow carries on.
const foundMs = 700;

const platformIsIos = () => Platform.OS === 'ios';

/** The phone has no screen lock, so keys cannot be kept behind it. It continues by itself once one is set. */
export function NoScreenLock({ openSettings, check, onResolved }: NoScreenLockProps) {
  const metrics = useOnboardingMetrics();
  const { compactHeight } = useLayout();

  const copy = lockCopy.noScreenLock;
  const { phase, run } = useMorphAction(checkingMs);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && check()) onResolved();
    });
    return () => {
      subscription.remove();
    };
  });

  useEffect(() => {
    if (phase !== 'done') return;
    const timer = setTimeout(onResolved, foundMs);
    return () => {
      clearTimeout(timer);
    };
  }, [phase, onResolved]);

  return (
    <StepLayout
      align="center"
      anchor="top"
      testID="no-screen-lock"
      mark={<IconPlate icon="lockPw" tone="warning" compact={compactHeight} />}
      markTop={metrics.plateTop}
      markGap={metrics.plateBottom}
      title={copy.title}
      body={copy.body(platformIsIos())}
      actions={
        <>
          <Announce message={phase === 'error' ? copy.recheck.error : null} />
          <Button
            label={copy.openSettings}
            icon={
              <Icon
                name="external"
                size={theme.size['icon-md']}
                color={theme.color.action['on-primary']}
              />
            }
            testID="open-settings"
            onPress={openSettings}
          />
          <MorphButton
            variant="secondary"
            phase={phase}
            labels={copy.recheck}
            testID="recheck-screen-lock"
            onPress={() => {
              void run(check);
            }}
          />
        </>
      }
    />
  );
}

export interface SigningUnavailableProps {
  /** Starts the check again; the screen goes away by itself when the phone can keep keys. */
  onRetry: () => void | Promise<void>;
}

// A check that has not moved the app on by now has failed, as far as the person can tell.
const retryMs = 1100;

/** Secure key storage is missing. There is no way to carry on without it. */
export function SigningUnavailable({ onRetry }: SigningUnavailableProps) {
  const metrics = useOnboardingMetrics();
  const { compactHeight } = useLayout();

  const copy = lockCopy.unavailable;
  const { phase, run } = useMorphAction(retryMs);
  return (
    <StepLayout
      align="center"
      anchor="top"
      testID="shell-unavailable"
      mark={<IconPlate icon="secWarn" tone="danger" compact={compactHeight} />}
      markTop={metrics.plateTop}
      markGap={metrics.plateBottom}
      title={copy.title}
      body={copy.body}
      actions={
        <MorphButton
          phase={phase}
          labels={copy.retry}
          testID="unavailable-retry"
          onPress={() => {
            void run(async () => {
              await onRetry();
              return false;
            });
          }}
        />
      }
    >
      <NumberedSteps steps={copy.steps} testID="unavailable-steps" />
    </StepLayout>
  );
}

export interface WalletUnreadableProps {
  /** Starts the read again; the screen goes away by itself when the keys open. */
  onRetry: () => void | Promise<void>;
  onRestore: () => void;
}

/** The sealed data did not open. The keys are safe; retrying is always allowed. */
export function WalletUnreadable({ onRetry, onRestore }: WalletUnreadableProps) {
  const metrics = useOnboardingMetrics();
  const { compactHeight } = useLayout();

  const copy = lockCopy.unreadable;
  const { phase, run } = useMorphAction(retryMs);
  return (
    <StepLayout
      align="center"
      anchor="top"
      testID="shell-unreadable"
      mark={<IconPlate icon="key" tone="warning" compact={compactHeight} />}
      markTop={metrics.plateTop}
      markGap={metrics.plateBottom}
      title={copy.title}
      body={copy.body}
      actions={
        <>
          <MorphButton
            phase={phase}
            labels={copy.retry}
            testID="unreadable-retry"
            onPress={() => {
              void run(async () => {
                await onRetry();
                return false;
              });
            }}
          />
          <Button
            label={copy.restore}
            variant="secondary"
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
  const metrics = useOnboardingMetrics();
  const eyes = useEyesSize();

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

  if (kind === 'compromised') {
    const ios = platformIsIos();
    return (
      <StepLayout
        align="center"
        anchor="top"
        testID="device-warning"
        mark={<GuardianMark size={eyes} mood="warn" decorative />}
        markTop={metrics.eyesTop}
        markGap={metrics.eyesBottom}
        title={copy.compromisedTitle}
        body={copy.compromisedBody(ios)}
        actions={<Button label={copy.understand} testID="device-understand" onPress={onContinue} />}
      >
        <Announce message={`${copy.compromisedTitle}. ${copy.compromisedBody(ios)}`} />
        <View style={styles.expander}>
          <Disclosure label={copy.whatThisMeans} testID="device-detail">
            <AppText variant="body" color="secondary" style={styles.center}>
              {copy.compromisedDetail(ios)}
            </AppText>
          </Disclosure>
        </View>
      </StepLayout>
    );
  }

  return (
    <>
      <StepLayout
        testID="device-warning"
        mark={<GuardianMark size={eyes} mood="warn" decorative />}
        title={copy.tamperedTitle}
        body={copy.tamperedBody}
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
        <Announce message={`${copy.tamperedTitle}. ${copy.tamperedBody}`} />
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
  expander: { alignSelf: 'center' },
  findings: { gap: theme.space['2.5'], marginTop: theme.space['2'] },
  finding: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2.5'] },
  findingText: { flex: 1 },
  tips: { gap: theme.space['3'] },
});
