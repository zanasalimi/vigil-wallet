import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AddressCard } from '../components/AddressCard';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { Toast } from '../components/Toast';
import { useAsyncAction } from '../components/useAsyncAction';
import { secondPasswordCopy, secondWalletCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';
import { useSecondAddress } from './useSecondAddress';

/**
 * The address the second password opens, derived on this phone. It shows nothing else: no
 * balance, no history and no request, so it works the same offline and in both wallets. Removing
 * the second password sits here too, so no other screen has to say whether one is set.
 */
export function SecondWalletScreen({ onBack }: { onBack: () => void }) {
  const { vault, platform, persona } = useWallet();
  useSecureScreen(vault);
  const { lookup, reload } = useSecondAddress();
  const [toast, setToast] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const { running, run } = useAsyncAction();

  function remove(): void {
    setRemoving(false);
    void run(async () => {
      const result = await vault.removeSecondPassword();
      if (result === 'removed') {
        persona.set((data) => ({ ...data, duressSet: false }));
        setToast(secondPasswordCopy.removed);
      } else if (result === 'failed') setToast(secondPasswordCopy.failed);
    });
  }

  return (
    <Screen title={secondWalletCopy.title} onBack={onBack}>
      {lookup.status === 'failed' ? (
        <EmptyState
          title={secondWalletCopy.unavailable}
          body={secondWalletCopy.unavailableBody}
          actionLabel={secondWalletCopy.retry}
          onAction={reload}
        />
      ) : lookup.status === 'ready' ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.content}
        >
          <AppText variant="sub" color="secondary" style={styles.body}>
            {secondWalletCopy.body}
          </AppText>
          <View style={styles.card}>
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
          </View>
          <Button
            label={secondPasswordCopy.remove}
            variant="ghost"
            state={running ? 'disabled' : 'default'}
            testID="second-wallet-remove"
            onPress={() => {
              setRemoving(true);
            }}
          />
        </ScrollView>
      ) : null}
      <Dialog
        visible={removing}
        variant="hold"
        verb={secondPasswordCopy.removeVerb}
        title={secondPasswordCopy.removeTitle}
        body={secondPasswordCopy.warning}
        confirm={{ label: secondPasswordCopy.remove, onPress: remove }}
        cancel={{
          label: secondPasswordCopy.cancel,
          onPress: () => {
            setRemoving(false);
          },
        }}
        testID="second-password-remove"
      />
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
  content: { paddingHorizontal: theme.space['screen-gutter'], paddingBottom: theme.space['8'] },
  body: { marginHorizontal: theme.space['1'], marginTop: theme.space['0.5'] },
  card: { marginBottom: theme.space['4'], marginTop: theme.space['4'] },
});
