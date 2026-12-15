import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { ProgressLine } from '../components/ProgressLine';
import { Sheet } from '../components/Sheet';
import { TextField } from '../components/TextField';
import { useSlowOp } from '../components/useSlowOp';
import { networksCopy } from '../copy/settings';
import { validateRpcUrl } from '../rpc/userEndpoint';
import { theme } from '../theme';

const copy = networksCopy.rpc;
// A node that has not answered in this long is treated as unreachable.
const checkTimeoutMs = 15_000;

export interface RpcAddressSheetProps {
  visible: boolean;
  network: string;
  chainId: number;
  /** The stored address, or undefined while the built-in ones are used. */
  current: string | undefined;
  offline: boolean;
  /** Asks the address which network it is. */
  probe: (url: string) => Promise<number>;
  onSave: (url: string) => void;
  onReset: () => void;
  onDismiss: () => void;
}

type Problem = keyof typeof copy.errors;

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('timeout'));
    }, checkTimeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('failed'));
      },
    );
  });
}

/**
 * Edits the person's own node address for one network. An address is kept only after it has said,
 * over https, that it serves this network, so a wrong or dead one never replaces a working default.
 */
export function RpcAddressSheet({
  visible,
  network,
  chainId,
  current,
  offline,
  probe,
  onSave,
  onReset,
  onDismiss,
}: RpcAddressSheetProps) {
  const [text, setText] = useState(current ?? '');
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A newer check, or closing the sheet, makes an older answer stale.
  const latest = useRef(0);
  const phase = useSlowOp({ running, timeoutMs: checkTimeoutMs, attempt });

  useEffect(() => {
    if (visible) {
      setText(current ?? '');
      setProblem(null);
    } else {
      latest.current += 1;
      setRunning(false);
    }
  }, [visible, current]);

  async function save(): Promise<void> {
    const checked = validateRpcUrl(text);
    if (!checked.ok) {
      setProblem(checked.reason);
      return;
    }
    latest.current += 1;
    const mine = latest.current;
    setProblem(null);
    setRunning(true);
    setAttempt((value) => value + 1);
    try {
      const served = await withTimeout(probe(checked.url));
      if (mine !== latest.current) return;
      setRunning(false);
      if (served !== chainId) setProblem('mismatch');
      else onSave(checked.url);
    } catch {
      if (mine !== latest.current) return;
      setRunning(false);
      setProblem('unreachable');
    }
  }

  const unchanged = text.trim() === (current ?? '');
  const blocked = offline || text.trim() === '' || unchanged;

  return (
    <Sheet
      visible={visible}
      title={copy.title(network)}
      onDismiss={onDismiss}
      actions={
        <View style={styles.actions}>
          <Button
            label={copy.save}
            state={running ? 'loading' : blocked ? 'disabled' : 'default'}
            onPress={() => {
              void save();
            }}
            testID="rpc-save"
          />
          {current === undefined ? null : (
            <Button
              label={copy.reset}
              variant="ghost"
              state={running ? 'disabled' : 'default'}
              onPress={onReset}
              testID="rpc-reset"
            />
          )}
        </View>
      }
    >
      <View style={styles.body}>
        <AppText color="secondary">{copy.body}</AppText>
        <TextField
          label={copy.label}
          value={text}
          onChangeText={(next) => {
            setText(next);
            setProblem(null);
          }}
          placeholder={copy.placeholder}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          disabled={running}
          {...(problem === null ? {} : { error: copy.errors[problem] })}
          testID="rpc-field"
        />
        {offline ? (
          <AppText variant="callout" color="secondary">
            {copy.offline}
          </AppText>
        ) : null}
        <ProgressLine
          phase={phase}
          words={copy.checking}
          stuckWords={copy.stuck}
          actions={[
            {
              label: copy.tryAgain,
              onPress: () => {
                void save();
              },
            },
          ]}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: { gap: theme.space['2'] },
  body: { gap: theme.space['3'] },
});
