import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { HoldButton } from '../components/HoldButton';
import { Sheet } from '../components/Sheet';
import { copy } from '../copy/copy';
import { Screen } from '../screens/Screen';
import { useStore } from '../store/store';
import { theme } from '../theme';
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

  useEffect(() => {
    // Opens the PIN pad (and the biometric prompt inside it) as soon as the screen appears.
    if (!lockedOut) void shell.unlock();
    // Only on appearing: a dismissed pad must not reopen itself in a loop.
  }, []);

  return (
    <Screen>
      <View style={styles.body} testID="lock-screen">
        <AppText variant="title-1" accessibilityRole="header">
          {lockedOut ? copy.lock.lockedOutTitle : copy.lock.title}
        </AppText>
        {unlocking ? (
          <View style={styles.row} accessibilityLiveRegion="polite">
            <ActivityIndicator color={theme.color.text.secondary} />
            <AppText color="secondary">{copy.lock.unlocking}</AppText>
          </View>
        ) : (
          <AppText color="secondary" accessibilityLiveRegion="polite" testID="lock-message">
            {lockedOut ? copy.lock.lockedOut(formatCountdown(remaining)) : copy.lock.pin}
          </AppText>
        )}
      </View>
      <View style={styles.actions}>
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
      </View>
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

const styles = StyleSheet.create({
  body: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: theme.space['screen-gutter'],
    gap: theme.space['3'],
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.space['3'] },
  actions: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['3'],
  },
});
