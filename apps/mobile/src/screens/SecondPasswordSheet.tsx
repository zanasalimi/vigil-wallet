import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { VigilSecretField } from '../../modules/signer/secretField';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { HoldButton } from '../components/HoldButton';
import { secretFieldHeight } from '../components/metrics';
import { Sheet } from '../components/Sheet';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { secondPasswordCopy } from '../copy/settings';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';

export interface SecondPasswordSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Called with the toast text once the second password was saved or removed. */
  onDone: (message: string) => void;
}

/**
 * Sets or removes the second password. Both act on the other wallet's slot with the same work
 * and the same words, so nothing on this sheet depends on which wallet is open.
 */
export function SecondPasswordSheet({ visible, onClose, onDone }: SecondPasswordSheetProps) {
  const { vault, persona } = useWallet();
  const [empty, setEmpty] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { running, run } = useAsyncAction();
  const phase = useSlowOp({ running, attempt });

  function close(): void {
    setError(null);
    setEmpty(true);
    setRemoving(false);
    onClose();
  }

  function set(): void {
    setError(null);
    void run(async () => {
      const result = await vault.setSecondPassword();
      if (result === 'set') {
        persona.set((data) => ({ ...data, duressSet: true }));
        onDone(secondPasswordCopy.saved);
        close();
      } else if (result === 'failed') setError(secondPasswordCopy.different);
    });
  }

  function remove(): void {
    setRemoving(false);
    setError(null);
    void run(async () => {
      const result = await vault.removeSecondPassword();
      if (result === 'removed') {
        persona.set((data) => ({ ...data, duressSet: false }));
        onDone(secondPasswordCopy.removed);
        close();
      } else if (result === 'failed') setError(secondPasswordCopy.failed);
    });
  }

  const waiting = running && (phase === 'explain' || phase === 'stuck' || phase === 'timeout');

  return (
    <>
      <Sheet
        visible={visible}
        title={secondPasswordCopy.title}
        detent="large"
        onDismiss={close}
        testID="second-password"
        actions={
          <>
            <HoldButton
              label={secondPasswordCopy.set}
              verb={secondPasswordCopy.setVerb}
              state={empty ? 'disabled' : running ? 'loading' : 'default'}
              testID="second-password-hold"
              onConfirm={set}
            />
            <Button
              variant="ghost"
              label={secondPasswordCopy.remove}
              state={running ? 'disabled' : 'default'}
              onPress={() => {
                setRemoving(true);
              }}
              testID="second-password-remove"
            />
          </>
        }
      >
        <AppText color="secondary">{secondPasswordCopy.body}</AppText>
        <Banner variant="warning" title={secondPasswordCopy.warning} message="" />
        <VigilSecretField
          purpose="second"
          submitLabel="done"
          style={{ height: secretFieldHeight }}
          onState={(state) => {
            setEmpty(state.empty);
            setError(null);
          }}
          onResult={(result) => {
            if (result.outcome === 'wrong') setError(secondPasswordCopy.wrong);
            else if (result.outcome === 'different_required' || result.outcome === 'weak') {
              setError(secondPasswordCopy.different);
            } else if (result.outcome === 'mismatch') setError(secondPasswordCopy.mismatch);
          }}
        />
        {error === null ? null : (
          <AppText
            variant="subhead"
            style={styles.error}
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
          >
            {error}
          </AppText>
        )}
        {waiting ? (
          <View style={styles.wait}>
            <AppText variant="footnote" color="secondary" accessibilityLiveRegion="polite">
              {secondPasswordCopy.working}
            </AppText>
            <Announce message={phase === 'explain' ? secondPasswordCopy.working : null} />
            {phase === 'explain' ? null : (
              <Button
                label={secondPasswordCopy.keepWaiting}
                variant="secondary"
                size="sm"
                width="auto"
                onPress={() => {
                  setAttempt((value) => value + 1);
                }}
              />
            )}
          </View>
        ) : null}
      </Sheet>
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
    </>
  );
}

const styles = StyleSheet.create({
  error: { color: theme.color.status.danger },
  wait: { gap: theme.space['2'], alignItems: 'flex-start' },
});
