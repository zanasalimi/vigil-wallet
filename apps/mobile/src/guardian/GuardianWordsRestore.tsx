import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { RadioCard } from '../components/RadioCard';
import { Sheet } from '../components/Sheet';
import { StatusCard } from '../components/StatusCard';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { guardianWordsCopy } from '../copy/settings';
import { Screen } from '../screens/Screen';
import { useSecureScreen } from '../shell/useSecureScreen';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import type { GuardianWordsRestoreResult } from './words';

export interface GuardianWordsRestoreProps {
  /** The guardian key is back; the next step scans the vault code. */
  onRestored: () => void;
  /** Wallet words belong to the wallet restore and are never accepted here. */
  onWalletWords: () => void;
  onBack: () => void;
}

type Which = 'guardian' | 'wallet';
type Failure = Extract<GuardianWordsRestoreResult, { status: 'failed' }>['reason'];

const failureText: Readonly<Record<Failure, string>> = {
  wrong_set: guardianWordsCopy.restore.wrongSet,
  invalid_set: guardianWordsCopy.restore.invalidSet,
  already_guarding: guardianWordsCopy.restore.already,
  internal: guardianWordsCopy.restore.failed,
};

/** Asks which words are being entered, then opens the native word picker for the guardian key. */
export function GuardianWordsRestore({
  onRestored,
  onWalletWords,
  onBack,
}: GuardianWordsRestoreProps) {
  const { native, vault, connectivity } = useWallet();
  useSecureScreen(vault);
  const offline = useStore(connectivity, (state) => state.offline);
  const words = native.guardianWords;
  const [which, setWhich] = useState<Which>('guardian');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [restored, setRestored] = useState(false);
  const [helping, setHelping] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { running, run } = useAsyncAction();
  const phase = useSlowOp({ running, attempt });
  const copy = guardianWordsCopy.restore;
  const explain = running && phase === 'explain';
  const stuck = running && (phase === 'stuck' || phase === 'timeout');

  function next(): void {
    if (restored) {
      onRestored();
      return;
    }
    if (which === 'wallet') {
      onWalletWords();
      return;
    }
    if (words === null) return;
    setFailure(null);
    void run(async () => {
      const result = await words.restore();
      if (result.status === 'restored') setRestored(true);
      else if (result.status === 'failed') setFailure(result.reason);
    });
  }

  return (
    <Screen
      title={copy.title}
      onBack={onBack}
      footer={
        <View style={styles.footer}>
          <Button
            label={copy.continue}
            state={
              restored
                ? 'default'
                : words === null && which === 'guardian'
                  ? 'disabled'
                  : running
                    ? 'loading'
                    : 'default'
            }
            onPress={next}
            testID="restore-continue"
          />
          {stuck ? (
            <View style={styles.row}>
              <Button
                label={copy.keepWaiting}
                variant="secondary"
                width="fill"
                onPress={() => {
                  setAttempt((value) => value + 1);
                }}
              />
              <Button label={copy.cancel} variant="ghost" width="fill" onPress={onBack} />
            </View>
          ) : null}
        </View>
      }
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <AppText color="secondary">{copy.body}</AppText>
        <AppText variant="headline">{copy.question}</AppText>
        <RadioCard
          title={copy.guardian}
          icon="shield"
          selected={which === 'guardian'}
          onSelect={() => {
            setWhich('guardian');
          }}
          testID="restore-guardian"
        />
        <RadioCard
          title={copy.wallet}
          icon="wallet"
          selected={which === 'wallet'}
          onSelect={() => {
            setWhich('wallet');
          }}
          testID="restore-wallet"
        />
        <Button
          label={copy.help}
          variant="ghost"
          width="auto"
          onPress={() => {
            setHelping(true);
          }}
        />
        {offline ? (
          <AppText variant="footnote" color="secondary">
            {copy.offlineNote}
          </AppText>
        ) : null}
        {explain || stuck ? (
          <AppText variant="footnote" color="secondary" accessibilityLiveRegion="polite">
            {copy.working}
          </AppText>
        ) : null}
        <Announce message={explain ? copy.working : null} />
        {failure === null ? null : (
          <AppText
            variant="subhead"
            style={styles.error}
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
          >
            {failureText[failure]}
          </AppText>
        )}
        {restored ? (
          <StatusCard
            icon="check"
            tone="ok"
            title={copy.done}
            subtitle={guardianWordsCopy.vigilNever}
          />
        ) : null}
      </ScrollView>
      <Sheet
        visible={helping}
        title={copy.helpTitle}
        onDismiss={() => {
          setHelping(false);
        }}
      >
        <AppText color="secondary">{guardianWordsCopy.explainer}</AppText>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['3'],
  },
  footer: { gap: theme.space['2'] },
  row: { flexDirection: 'row', gap: theme.space['3'] },
  error: { color: theme.color.status.danger },
});
