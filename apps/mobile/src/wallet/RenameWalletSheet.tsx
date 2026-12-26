import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';

import type { Wallet } from '../../modules/signer';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { ProgressLine } from '../components/ProgressLine';
import { Sheet } from '../components/Sheet';
import { slowOpTimeouts } from '../components/slowOp';
import { useSlowOp } from '../components/useSlowOp';
import { addWalletCopy, renameCopy } from '../copy/addWallet';
import { theme } from '../theme';
import { NameField } from './add/NameField';
import { addFailureMessage, signerWalletOps, type WalletOps } from './addWallet';
import { useWalletName } from './useWalletName';

export interface RenameWalletSheetProps {
  visible: boolean;
  wallet: Wallet;
  onClose: () => void;
  /** The name the signer saved, so the pill can morph to it. */
  onRenamed: (name: string) => void;
  ops?: Pick<WalletOps, 'checkName' | 'rename'>;
}

/** Renames one wallet. The signer counts characters and refuses duplicates; this sheet only asks and shows. */
export function RenameWalletSheet({
  visible,
  wallet,
  onClose,
  onRenamed,
  ops = signerWalletOps,
}: RenameWalletSheetProps) {
  const [name, setName] = useState(wallet.name);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const unchanged = name.trim() === wallet.name;
  const check = useWalletName(unchanged ? '' : name, wallet.id, ops.checkName);
  const phase = useSlowOp({ running, timeoutMs: slowOpTimeouts.standard, attempt });

  useEffect(() => {
    if (visible) {
      setName(wallet.name);
      setError(null);
      setRunning(false);
    }
  }, [visible, wallet.name]);

  const checked = check.status === 'ok' ? check.name : null;
  const canSave = checked !== null && !running;

  async function save() {
    if (checked === null || running) return;
    // The sheet closes on success, and a keyboard left open would stay over the screen behind it.
    Keyboard.dismiss();
    setRunning(true);
    setError(null);
    try {
      const result = await ops.rename(wallet.id, checked);
      setRunning(false);
      if (result.status === 'renamed') {
        onRenamed(checked);
        return;
      }
      if (result.status === 'locked') {
        onClose();
        return;
      }
      if (result.status === 'unknown' || result.status === 'failed') {
        setError(renameCopy.failed);
        return;
      }
      setError(
        result.status === 'unreadable'
          ? addWalletCopy.unreadable
          : (addFailureMessage(result.status, { limit: 0, name: checked, listed: null }) ??
              renameCopy.failed),
      );
    } catch {
      setRunning(false);
      setError(renameCopy.failed);
    }
  }

  return (
    <Sheet
      visible={visible}
      title={renameCopy.title}
      onDismiss={onClose}
      testID="rename-sheet"
      actions={
        <View style={styles.actions}>
          <Button
            label={renameCopy.save}
            state={running ? 'loading' : canSave ? 'default' : 'disabled'}
            onPress={() => {
              void save();
            }}
            testID="rename-save"
          />
          <ProgressLine
            phase={phase}
            words={renameCopy.saving}
            actions={[
              {
                label: addWalletCopy.name.keepWaiting,
                onPress: () => {
                  setAttempt((value) => value + 1);
                },
              },
            ]}
          />
          <Button
            label={renameCopy.cancel}
            variant="ghost"
            onPress={onClose}
            testID="rename-cancel"
          />
        </View>
      }
    >
      <View style={styles.body}>
        <NameField
          value={name}
          onChangeText={(text) => {
            setName(text);
            setError(null);
          }}
          check={check}
          submitError={error}
          onSubmit={() => {
            void save();
          }}
        />
        {unchanged ? (
          <AppText variant="footnote" color="secondary">
            {renameCopy.unchanged}
          </AppText>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['3'] },
  actions: { gap: theme.space['3'] },
});
