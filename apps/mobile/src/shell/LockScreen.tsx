import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';

import { liveRegion } from '../components/a11y';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { HoldButton } from '../components/HoldButton';
import { Sheet } from '../components/Sheet';
import { copy } from '../copy/copy';
import { Screen } from '../screens/Screen';
import { useStore } from '../store/store';
import { spring, theme } from '../theme';
import type { Vault } from '../vault/vault';
import { formatCountdown } from './autoLock';
import type { Shell } from './controller';
import { useLockout } from './useLockout';

export interface LockScreenProps {
  shell: Shell;
  vault: Vault;
}

/**
 * Shows nothing of the wallet: no account, balance, address or network. The native PIN pad
 * does the checking; this screen opens it, shows the wait after too many wrong tries and
 * offers the way out for someone who forgot the PIN.
 */
export function LockScreen({ shell, vault }: LockScreenProps) {
  const phase = useStore(shell.phase, (value) => value.kind);
  const remaining = useLockout(vault);
  const [forgot, setForgot] = useState(false);
  const lockedOut = remaining > 0;
  const unlocking = phase === 'unlocking';
  const message = lockedOut
    ? copy.lock.lockedOut(formatCountdown(remaining))
    : unlocking
      ? copy.lock.unlocking
      : copy.lock.pin;

  useEffect(() => {
    // Opens the PIN pad (and the biometric prompt inside it) as soon as the screen appears.
    // Setup that finishes with the wallet already open shows this screen while it loads the
    // store, and asking for the PIN again there would make the new user type it twice.
    if (!lockedOut && phase !== 'unlocking') void shell.unlock();
    // Only on appearing: a dismissed pad must not reopen itself in a loop.
  }, []);

  return (
    <Screen>
      <View style={styles.body} testID="lock-screen">
        <GuardianMark
          size="lg"
          mood={lockedOut ? 'warn' : unlocking ? 'scan' : 'idle'}
          testID="lock-guardian"
        />
        <Announce message={message} />
        <Animated.View entering={rise(0)} style={styles.text}>
          <AppText variant="title-1" accessibilityRole="header" style={styles.center}>
            {lockedOut ? copy.lock.lockedOutTitle : copy.lock.title}
          </AppText>
          <AppText
            color="secondary"
            {...liveRegion('polite')}
            testID="lock-message"
            style={styles.center}
          >
            {message}
          </AppText>
        </Animated.View>
      </View>
      <Animated.View entering={rise(1)} style={styles.actions}>
        <Button
          label={copy.lock.unlock}
          testID="unlock"
          state={lockedOut ? 'disabled' : unlocking ? 'loading' : 'default'}
          onPress={() => {
            void shell.unlock();
          }}
        />
        <Button
          label={copy.lock.forgot}
          variant="ghost"
          testID="forgot-pin"
          onPress={() => {
            setForgot(true);
          }}
        />
      </Animated.View>
      <Sheet
        visible={forgot}
        title={copy.lock.forgotTitle}
        onDismiss={() => {
          setForgot(false);
        }}
        actions={
          <>
            <HoldButton
              variant="destructive"
              label={copy.lock.forgotHold}
              testID="erase-hold"
              onConfirm={() => {
                setForgot(false);
                // The device passcode prompt comes from the native erase, before anything goes.
                void shell.erase('device', 'restore');
              }}
            />
            <Button
              label={copy.lock.cancel}
              variant="ghost"
              testID="forgot-cancel"
              onPress={() => {
                setForgot(false);
              }}
            />
          </>
        }
      >
        <AppText color="secondary">{copy.lock.forgotBody}</AppText>
      </Sheet>
    </Screen>
  );
}

// The lock UI rises under the guardian one piece at a time, on the same spring as sheets.
function rise(index: number) {
  return FadeInDown.delay(index * lockStagger)
    .springify()
    .stiffness(spring('smooth').stiffness)
    .damping(spring('smooth').damping)
    .reduceMotion(ReduceMotion.System);
}

const lockStagger = 45;

const styles = StyleSheet.create({
  body: {
    alignItems: 'center',
    flex: 1,
    gap: theme.space['6'],
    justifyContent: 'center',
    paddingHorizontal: theme.space['screen-gutter'],
  },
  text: { alignItems: 'center', gap: theme.space['1.5'] },
  center: { textAlign: 'center' },
  actions: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['3'],
  },
});
