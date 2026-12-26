import { useEffect, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';

import { AddressCard } from '../components/AddressCard';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import type { GuardianMood } from '../components/guardian';
import { Toast } from '../components/Toast';
import { secondPasswordCopy, secondWalletCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';
import { useSecondAddress } from './useSecondAddress';

export interface SecondPasswordReadyScreenProps {
  /** Back to the Advanced security list. Android's back button does the same. */
  onDone: () => void;
}

// The kit lets the guardian rest for a beat before it smiles.
const settleMs = 260;

/** Shown once the second password is sealed: the new wallet's address and a nudge to use it. */
export function SecondPasswordReadyScreen({ onDone }: SecondPasswordReadyScreenProps) {
  const { vault, platform } = useWallet();
  useSecureScreen(vault);
  const { lookup, reload } = useSecondAddress();
  const [mood, setMood] = useState<GuardianMood>('idle');
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setMood('ok');
    }, settleMs);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    // The create screen is gone from the stack, so Back would land on the intro; the list is the way out.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onDone();
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, [onDone]);

  return (
    <Screen footer={<Button label={secondPasswordCopy.ready.done} onPress={onDone} />}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <GuardianMark size="lg" mood={mood} decorative testID="second-password-eyes" />
        <AppText variant="title-1" accessibilityRole="header" style={styles.title}>
          {secondPasswordCopy.ready.title}
        </AppText>
        <AppText variant="lead" color="secondary" style={styles.body}>
          {secondPasswordCopy.ready.body}
        </AppText>
        <View style={styles.card}>
          {lookup.status === 'ready' ? (
            <AddressCard
              address={lookup.address}
              note={secondWalletCopy.note}
              copyLabel={secondWalletCopy.copy}
              onCopy={() => {
                void platform.copyText(lookup.address).then(() => {
                  setToast(secondWalletCopy.copied);
                });
              }}
            />
          ) : lookup.status === 'failed' ? (
            <>
              <AppText color="secondary" style={styles.center}>
                {secondWalletCopy.unavailable}
              </AppText>
              <Button
                label={secondWalletCopy.retry}
                variant="secondary"
                width="auto"
                onPress={reload}
              />
            </>
          ) : null}
        </View>
      </ScrollView>
      <Toast
        visible={toast !== null}
        message={toast ?? ''}
        onDismiss={() => {
          setToast(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: theme.space['6'],
  },
  title: { marginTop: theme.space['5'], textAlign: 'center' },
  body: { marginTop: theme.space['2.5'], textAlign: 'center' },
  card: { alignSelf: 'stretch', gap: theme.space['3'], marginTop: theme.space['5'] },
  center: { textAlign: 'center' },
});
