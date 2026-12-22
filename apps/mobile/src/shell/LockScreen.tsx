import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { VigilSecretField, type SecretOutcome } from '../../modules/signer';
import { liveRegion } from '../components/a11y';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { haptic } from '../components/haptics';
import { Icon } from '../components/Icon';
import { ProgressLine } from '../components/ProgressLine';
import { useSlowOp } from '../components/useSlowOp';
import { lockCopy } from '../copy/lock';
import { useLayout } from '../layout/useLayout';
import { Reveal, reveal } from '../motion/Reveal';
import { useStore } from '../store/store';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import { biometricKind as sensorKind } from './biometricKind';
import { formatCountdown } from './autoLock';
import type { Shell } from './controller';
import { BiometricsAgainSheet } from './BiometricsAgainSheet';
import { ForgotSheet } from './ForgotSheet';
import { LockFace } from './LockFace';
import {
  lockBottomOffset,
  lockFaceOffset,
  lockFaceSize,
  lockKeyboardScale,
  lockWarnMs,
} from './lockMetrics';
import { useKeyboardVisible } from './useKeyboardVisible';
import { useLockout } from './useLockout';
import { useSecureScreen } from './useSecureScreen';

export type LockNotice = 'connection' | 'device' | null;

export interface LockScreenProps {
  shell: Shell;
  vault: Vault;
  /** False while the splash still covers the screen; the pieces rise once it turns true. */
  revealed?: boolean;
  notice?: LockNotice;
  onDeviceDetails?: () => void;
}

/**
 * Shows nothing of the wallet. The password is typed into the native field, which checks it and
 * reports only an outcome; this screen lays the page out around it, owns the wait after too many
 * tries and offers biometrics and the way out for a forgotten password.
 */
export function LockScreen({
  shell,
  vault,
  revealed = true,
  notice = null,
  onDeviceDetails,
}: LockScreenProps) {
  useSecureScreen(vault);
  const { height, fontScale } = useWindowDimensions();
  const { column } = useLayout('sheet');
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardVisible();
  const phase = useStore(shell.phase, (value) => value.kind);
  const foreground = useStore(shell.foreground, (value) => value);
  const polled = useLockout(vault);
  const [localWait, setLocalWait] = useState<{ until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [wrong, setWrong] = useState(0);
  // Counted by the signer, so a restart does not forget the earlier misses.
  const [triesLeft, setTriesLeft] = useState<number | null>(null);
  const [failedOnce, setFailedOnce] = useState(false);
  const [mood, setMood] = useState<'idle' | 'happy' | 'warn'>('idle');
  const [forgot, setForgot] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // After a password unlock that followed a biometrics change, the wallet waits for this answer.
  const [offerAgain, setOfferAgain] = useState<{ mustSetPassword: boolean } | null>(null);

  useEffect(() => {
    if (localWait === null) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [localWait]);

  const localRemaining = localWait === null ? 0 : Math.max(0, localWait.until - now);
  const remaining = Math.max(polled, localRemaining);
  const lockedOut = remaining > 0;
  const unlocking = phase === 'unlocking';
  // Read first: it is what notices that the enrolled biometrics changed.
  const mustUsePassword = vault.passwordRequired();
  // Read again after a prompt, since the signer finds out a key was invalidated only when it opens it.
  const [biometricsChanged, setBiometricsChanged] = useState(() => vault.biometricsChanged());
  const passwordNeeded = mustUsePassword || biometricsChanged;
  const offerBiometrics = !passwordNeeded && vault.biometricsEnrolled();
  const slow = useSlowOp({ running: unlocking, attempt });

  const small = lockFaceSize(height) === 'compact';
  const hideFace = keyboard && (small || fontScale >= lockKeyboardScale);

  async function tryBiometrics() {
    await shell.unlock();
    setBiometricsChanged(vault.biometricsChanged());
  }

  useEffect(() => {
    // Biometric first: the system prompt opens as the screen settles. A cancelled prompt leaves the
    // field as it is. Never while the password is required.
    if (offerBiometrics && !lockedOut && phase === 'locked' && shell.claimAutoUnlock()) {
      void tryBiometrics();
    }
    // Runs again on the return from the background, where an auto-lock built this screen.
  }, [foreground]);

  // The amber look is a flinch, not a state: the message below keeps saying what went wrong.
  useEffect(() => {
    if (mood !== 'warn') return undefined;
    const settle = setTimeout(() => {
      setMood('idle');
    }, lockWarnMs);
    return () => {
      clearTimeout(settle);
    };
  }, [mood, wrong]);

  const fade = useSharedValue(1);
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));

  function onResult(result: SecretOutcome) {
    switch (result.outcome) {
      case 'unlocked':
        haptic('success');
        setMood('happy');
        setWrong(0);
        setTriesLeft(null);
        if (
          biometricsChanged &&
          !result.mustSetPassword &&
          vault.capabilities().biometrics !== 'none'
        ) {
          setOfferAgain({ mustSetPassword: result.mustSetPassword });
          return;
        }
        fade.value = withTiming(0, { duration: theme.motion.duration.fade });
        void shell.opened(result.mustSetPassword);
        return;
      case 'wrong':
        haptic('error');
        setMood('warn');
        setFailedOnce(false);
        setWrong((count) => count + 1);
        setTriesLeft(vault.triesLeft());
        return;
      case 'locked_out':
        haptic('error');
        setMood('warn');
        setLocalWait({ until: Date.now() + result.remainingMs });
        setNow(Date.now());
        return;
      case 'cancelled':
      case 'different_required':
      case 'done':
      case 'failed':
      case 'mismatch':
      case 'weak':
        // Anything else fails closed: the field stays and nothing is claimed about the password.
        setFailedOnce(true);
    }
  }

  const message = lockedOut
    ? lockCopy.lockedOut(formatCountdown(remaining))
    : wrong > 0 && !failedOnce
      ? triesLeft !== null
        ? `${lockCopy.wrong} · ${lockCopy.triesLeft(triesLeft)}`
        : lockCopy.wrong
      : failedOnce
        ? lockCopy.failed
        : lockCopy.prompt;

  const kind = sensorKind(vault);
  const faceMood = lockedOut ? 'sleep' : mood;
  const enrolAgain = async () => (await vault.enrolBiometrics()) === 'enrolled';
  const noticeText =
    notice === 'connection'
      ? lockCopy.connectionNotice
      : notice === 'device'
        ? lockCopy.deviceNotice
        : null;

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        testID="lock-screen"
      >
        <View
          style={[
            styles.column,
            {
              maxWidth: column,
              paddingTop: lockFaceOffset(insets.top, lockFaceSize(height)),
              paddingBottom: lockBottomOffset(insets.bottom, lockFaceSize(height)),
            },
          ]}
        >
          {hideFace ? null : (
            <Reveal index={0} revealed={revealed} start={reveal.lockStart} step={reveal.lockStep}>
              <LockFace size={lockFaceSize(height)} mood={faceMood} testID="lock-guardian" />
            </Reveal>
          )}
          <Reveal
            index={1}
            revealed={revealed}
            start={reveal.lockStart}
            step={reveal.lockStep}
            style={[styles.titleBlock, small ? styles.titleBlockCompact : null]}
          >
            <AppText
              variant={small ? 'title-sm' : 'title-1'}
              accessibilityRole="header"
              style={[styles.center, styles.title]}
            >
              {lockCopy.title}
            </AppText>
            {noticeText === null ? null : (
              <View style={styles.notice} testID="lock-notice">
                <AppText variant="callout" style={styles.noticeText}>
                  {noticeText}
                </AppText>
                {notice === 'device' && onDeviceDetails !== undefined ? (
                  <Pressable
                    accessibilityRole="link"
                    onPress={onDeviceDetails}
                    hitSlop={theme.space['2']}
                    testID="lock-device-details"
                  >
                    <AppText variant="callout" weight="600" style={styles.noticeText}>
                      {lockCopy.deviceDetails}
                    </AppText>
                  </Pressable>
                ) : null}
              </View>
            )}
            {biometricsChanged ? (
              <AppText
                variant="message"
                style={[styles.center, styles.changedNote]}
                testID="lock-biometrics-changed"
              >
                {lockCopy.changedNote(kind)}
              </AppText>
            ) : null}
            <AppText
              variant="callout"
              weight="400"
              color="secondary"
              style={[styles.center, styles.message]}
              {...liveRegion(wrong > 0 || lockedOut ? 'assertive' : 'polite')}
              testID="lock-message"
            >
              {message}
            </AppText>
            <Announce message={message} />
          </Reveal>
          <Reveal
            index={2}
            revealed={revealed}
            start={reveal.lockStart}
            step={reveal.lockStep}
            style={[styles.fieldBlock, small ? styles.fieldBlockCompact : null]}
          >
            <Animated.View
              pointerEvents={lockedOut ? 'none' : 'auto'}
              style={[styles.field, fadeStyle, lockedOut ? styles.fieldOff : undefined]}
            >
              <VigilSecretField
                purpose="unlock"
                submitLabel="unlock"
                style={styles.native}
                onResult={onResult}
              />
            </Animated.View>
            {unlocking ? (
              <ProgressLine
                phase={slow}
                words={lockCopy.checking}
                stuckWords={lockCopy.checkingStuck}
                align="center"
                actions={[
                  {
                    label: lockCopy.tryAgain,
                    onPress: () => {
                      setAttempt((count) => count + 1);
                    },
                  },
                ]}
                testID="lock-slow"
              />
            ) : null}
          </Reveal>
          <Reveal
            index={3}
            revealed={revealed}
            start={reveal.lockStart}
            step={reveal.lockStep}
            style={styles.bottom}
          >
            {offerBiometrics ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={lockCopy.biometric(kind)}
                accessibilityState={{ disabled: lockedOut }}
                disabled={lockedOut}
                onPress={() => {
                  void tryBiometrics();
                }}
                style={[styles.bio, lockedOut ? styles.fieldOff : undefined]}
                testID="lock-biometric"
              >
                {({ pressed }) => (
                  <>
                    <View
                      style={[
                        styles.bioPlate,
                        small ? styles.bioPlateCompact : null,
                        pressed ? styles.bioPlatePressed : undefined,
                      ]}
                    >
                      <Icon
                        name={kind === 'face-id' || kind === 'face' ? 'faceid' : 'finger'}
                        size={theme.size['icon-bio']}
                        color={theme.color.text.primary}
                      />
                    </View>
                    <AppText variant="subhead" weight="600" color="secondary">
                      {lockCopy.biometric(kind)}
                    </AppText>
                  </>
                )}
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={lockCopy.forgot}
              hitSlop={theme.space['2']}
              onPress={() => {
                setForgot(true);
              }}
              style={({ pressed }) => [styles.forgot, pressed ? styles.forgotPressed : undefined]}
              testID="forgot-password"
            >
              <AppText variant="subhead" weight="600" color="secondary">
                {lockCopy.forgot}
              </AppText>
            </Pressable>
          </Reveal>
        </View>
      </ScrollView>
      <BiometricsAgainSheet
        visible={offerAgain !== null}
        kind={kind}
        onTurnOn={enrolAgain}
        onDone={() => {
          fade.value = withTiming(0, { duration: theme.motion.duration.fade });
          void shell.opened(offerAgain?.mustSetPassword ?? false);
        }}
      />
      <ForgotSheet
        visible={forgot}
        shell={shell}
        onDismiss={() => {
          setForgot(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: theme.color.background.canvas, flex: 1 },
  scroll: { flexGrow: 1 },
  column: {
    alignItems: 'center',
    alignSelf: 'center',
    flexGrow: 1,
    width: '100%',
  },
  titleBlock: {
    alignItems: 'center',
    gap: theme.space['1.5'],
    marginTop: theme.space['5'] + theme.space['0.5'],
    width: '100%',
  },
  titleBlockCompact: { marginTop: theme.space['3.5'] },
  // The kit leaves a full line under the title before the message.
  title: { marginBottom: theme.space['6'] + theme.space['1'] },
  center: { textAlign: 'center' },
  message: { paddingHorizontal: theme.space['6'] },
  notice: { alignItems: 'center', gap: theme.space['0.5'], marginHorizontal: theme.space['6'] },
  noticeText: { color: theme.color.status.warning, textAlign: 'center' },
  changedNote: {
    color: theme.color.status.warning,
    marginHorizontal: theme.space['6'] + theme.space['1'],
  },
  fieldBlock: {
    gap: theme.space['3'],
    marginTop: theme.space['6'] + theme.space['0.5'],
    width: '100%',
  },
  fieldBlockCompact: { marginTop: theme.space['4'] },
  field: { paddingHorizontal: theme.space['6'] },
  fieldOff: { opacity: theme.opacity.disabled },
  native: { height: theme.size['field-pill'], width: '100%' },
  bottom: {
    alignItems: 'center',
    flexGrow: 1,
    gap: theme.space['3'],
    justifyContent: 'flex-end',
    marginTop: theme.space['6'],
    width: '100%',
  },
  forgot: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: theme.space['4'],
    height: theme.space['8'],
    justifyContent: 'center',
    paddingHorizontal: theme.space['3'],
  },
  forgotPressed: { backgroundColor: theme.color.background['surface-1'] },
  bio: { alignItems: 'center', gap: theme.space['2.5'], minHeight: theme.size['touch-min-ios'] },
  bioPlatePressed: { backgroundColor: theme.color.background['surface-3'] },
  bioPlateCompact: {
    borderRadius: theme.size['bio-plate-sm'] / 2,
    height: theme.size['bio-plate-sm'],
    width: theme.size['bio-plate-sm'],
  },
  bioPlate: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.size['bio-plate'] / 2,
    height: theme.size['bio-plate'],
    justifyContent: 'center',
    width: theme.size['bio-plate'],
  },
});
