import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ImportHandle, Wallet } from '../../../modules/signer';
import { AddressBlock } from '../../components/AddressText';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Checkbox } from '../../components/Checkbox';
import { Icon, type IconName } from '../../components/Icon';
import { ProgressLine } from '../../components/ProgressLine';
import { ResultLine } from '../../components/ResultLine';
import { Row } from '../../components/Row';
import { Sheet } from '../../components/Sheet';
import { FieldButton, TextField } from '../../components/TextField';
import { Spinner } from '../../components/Spinner';
import { slowOpTimeouts } from '../../components/slowOp';
import { useSlowOp } from '../../components/useSlowOp';
import { addWalletCopy } from '../../copy/addWallet';
import { sendCopy } from '../../copy/send';
import { useRecipient } from '../../send/useRecipient';
import { theme } from '../../theme';
import { sanitizeDappText } from '../../walletconnect/sanitize';
import { useWallet } from '../context';
import {
  addFailureMessage,
  defaultNameFor,
  importBeginMessage,
  signerWalletOps,
  type WalletOps,
} from '../addWallet';
import { useWalletName } from '../useWalletName';
import { NameField } from './NameField';

export interface AddWalletSheetProps {
  visible: boolean;
  wallets: readonly Wallet[];
  limit: number;
  /** The signer cannot make another wallet from the recovery phrase. */
  keysExhausted: boolean;
  onClose: () => void;
  /** Called once with the new wallet and the toast words. The host selects it and closes the sheet. */
  onAdded: (wallet: Wallet, message: string) => void;
  ops?: WalletOps;
  /** The camera step of the watch flow. Without it the scan button is not offered. */
  renderScanner?: (handlers: {
    onAddress: (address: string) => void;
    onPaste: () => void;
  }) => ReactNode;
}

type Step =
  | { kind: 'choose' }
  | { kind: 'name' }
  | { kind: 'watch' }
  | { kind: 'watchScan' }
  | { kind: 'watchCheck'; address: string; resolvedFrom: string | null }
  | { kind: 'importWarning' }
  | { kind: 'importName'; handle: ImportHandle; address: string };

const depth: Readonly<Record<Step['kind'], number>> = {
  choose: 0,
  name: 1,
  watch: 1,
  watchScan: 2,
  importWarning: 1,
  watchCheck: 2,
  importName: 2,
};

function takenNames(wallets: readonly Wallet[]): string[] {
  return wallets.map((wallet) => wallet.name);
}

interface ChooseRow {
  key: 'create' | 'watch' | 'import';
  icon: IconName;
  disabled: boolean;
  onPress: () => void;
}

/**
 * Adds a wallet in steps: pick a way, name it, or watch an address, or import a key. Nothing is saved until
 * the last step's single write, so closing at any point discards what was typed with no question.
 */
export function AddWalletSheet({
  visible,
  wallets,
  limit,
  keysExhausted,
  onClose,
  onAdded,
  ops = signerWalletOps,
  renderScanner,
}: AddWalletSheetProps) {
  const services = useWallet();
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [name, setName] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [address, setAddress] = useState('');
  const [checked, setChecked] = useState(false);
  const held = useRef<ImportHandle | null>(null);
  const full = wallets.length >= limit;

  const check = useWalletName(
    step.kind === 'name' || step.kind === 'watchCheck' || step.kind === 'importName' ? name : '',
    null,
    ops.checkName,
  );
  const phase = useSlowOp({ running, timeoutMs: slowOpTimeouts.standard, attempt });
  const { state: recipient } = useRecipient(step.kind === 'watch' ? address : '', []);

  const discardKey = useCallback(() => {
    const handle = held.current;
    held.current = null;
    if (handle !== null) void ops.importDiscard(handle).catch(() => undefined);
  }, [ops]);

  const reset = useCallback(() => {
    discardKey();
    setStep({ kind: 'choose' });
    setName('');
    setAddress('');
    setSubmitError(null);
    setNotice(null);
    setRunning(false);
    setChecked(false);
  }, [discardKey]);

  // A closed sheet keeps nothing: not the typed name, not a key waiting in native memory.
  useEffect(() => {
    if (!visible) reset();
  }, [visible, reset]);
  useEffect(
    () => () => {
      const handle = held.current;
      if (handle !== null) void ops.importDiscard(handle).catch(() => undefined);
    },
    [ops],
  );

  const close = useCallback(() => {
    reset();
    onClose();
  }, [reset, onClose]);

  const goTo = (next: Step, nextName = '') => {
    setStep(next);
    setName(nextName);
    setSubmitError(null);
    setNotice(null);
    setChecked(false);
  };

  const back = useCallback(() => {
    if (step.kind === 'choose') {
      close();
      return;
    }
    if (step.kind === 'watchCheck' || step.kind === 'watchScan') {
      setStep({ kind: 'watch' });
    } else if (step.kind === 'importName') {
      discardKey();
      setStep({ kind: 'importWarning' });
    } else {
      setStep({ kind: 'choose' });
    }
    setSubmitError(null);
    setNotice(null);
  }, [step.kind, close, discardKey]);

  const failWith = (message: string | null) => {
    if (message === null) {
      close();
      return;
    }
    setSubmitError(message);
  };

  const finish = (wallet: Wallet, message: string) => {
    held.current = null;
    setRunning(false);
    onAdded(wallet, message);
    reset();
  };

  const nameToSave = check.status === 'ok' ? check.name : null;
  const canSubmit = nameToSave !== null && !running;

  async function submitName() {
    if (nameToSave === null || running) return;
    setRunning(true);
    setSubmitError(null);
    try {
      if (step.kind === 'name') {
        const result = await ops.add(nameToSave);
        if (result.status === 'added') {
          finish(result.wallet, addWalletCopy.added);
          return;
        }
        setRunning(false);
        failWith(addFailureMessage(result.status, { limit, name: nameToSave, listed: null }));
      } else if (step.kind === 'watchCheck') {
        const result = await ops.addWatch(step.address, nameToSave);
        if (result.status === 'added') {
          finish(result.wallet, addWalletCopy.watch.added(result.wallet.name));
          return;
        }
        setRunning(false);
        const listed =
          wallets.find((wallet) => wallet.address.toLowerCase() === step.address.toLowerCase())
            ?.kind ?? null;
        failWith(addFailureMessage(result.status, { limit, name: nameToSave, listed }));
      } else if (step.kind === 'importName') {
        const result = await ops.importCommit(step.handle, nameToSave);
        if (result.status === 'added') {
          finish(result.wallet, addWalletCopy.import.added);
          return;
        }
        setRunning(false);
        if (result.status === 'expired') {
          held.current = null;
          setStep({ kind: 'importWarning' });
          setNotice(addWalletCopy.import.expired);
          return;
        }
        // A name error keeps the key in memory, so the person only fixes the name.
        failWith(addFailureMessage(result.status, { limit, name: nameToSave, listed: null }));
      }
    } catch {
      setRunning(false);
      setSubmitError(
        step.kind === 'importName' ? addWalletCopy.import.failed : addWalletCopy.failed,
      );
    }
  }

  async function beginImport() {
    if (running) return;
    setRunning(true);
    setNotice(null);
    try {
      const result = await ops.importBegin();
      setRunning(false);
      if (result.status === 'ready') {
        held.current = result.handle;
        goTo(
          { kind: 'importName', handle: result.handle, address: result.address },
          defaultNameFor('Imported', takenNames(wallets)),
        );
        return;
      }
      const message = importBeginMessage(result.status, limit);
      if (result.status === 'locked') close();
      else if (message !== null) setNotice(message);
    } catch {
      setRunning(false);
      setNotice(addWalletCopy.import.failed);
    }
  }

  const rows: readonly ChooseRow[] = [
    {
      key: 'create',
      icon: 'plus',
      disabled: full || keysExhausted,
      onPress: () => {
        goTo({ kind: 'name' }, defaultNameFor('Wallet', takenNames(wallets)));
      },
    },
    {
      key: 'watch',
      icon: 'eye',
      disabled: full,
      onPress: () => {
        goTo({ kind: 'watch' });
        setAddress('');
      },
    },
    {
      key: 'import',
      icon: 'import',
      disabled: full,
      onPress: () => {
        goTo({ kind: 'importWarning' });
      },
    },
  ];

  let title: string = addWalletCopy.title;
  let body: ReactNode;
  let actions: ReactNode = null;

  const submitButton = (label: string, busyLabel: string) => (
    <View style={styles.actions}>
      <Button
        label={label}
        state={running ? 'loading' : canSubmit ? 'default' : 'disabled'}
        onPress={() => {
          void submitName();
        }}
        testID="add-submit"
      />
      <ProgressLine
        phase={phase}
        words={busyLabel}
        actions={[
          {
            label: addWalletCopy.name.keepWaiting,
            onPress: () => {
              setAttempt((value) => value + 1);
            },
          },
        ]}
        testID="add-progress"
      />
    </View>
  );

  if (step.kind === 'choose') {
    body = (
      <View style={styles.body}>
        {full ? (
          <Banner
            variant="info"
            title={addWalletCopy.full.title(limit)}
            message={addWalletCopy.full.message}
            testID="add-full"
          />
        ) : keysExhausted ? (
          <Banner
            variant="info"
            title={addWalletCopy.keysExhausted}
            message=""
            testID="add-exhausted"
          />
        ) : null}
        <View accessibilityLabel={addWalletCopy.rowsLabel} style={styles.list}>
          {rows.map((row) => (
            <Row
              key={row.key}
              variant="navigation"
              title={addWalletCopy.rows[row.key].title}
              subtitle={addWalletCopy.rows[row.key].line}
              leading={
                <Icon
                  name={row.icon}
                  size={theme.size['icon-md']}
                  color={theme.color.text.primary}
                />
              }
              control="chevron"
              state={row.disabled ? 'disabled' : 'default'}
              {...(row.disabled ? {} : { onPress: row.onPress })}
              testID={`add-${row.key}`}
            />
          ))}
        </View>
      </View>
    );
  } else if (step.kind === 'name') {
    title = addWalletCopy.name.title;
    body = (
      <View style={styles.body}>
        <AppText color="secondary">{addWalletCopy.name.line}</AppText>
        <NameField
          value={name}
          onChangeText={(text) => {
            setName(text);
            setSubmitError(null);
          }}
          check={check}
          submitError={submitError}
          onSubmit={() => {
            void submitName();
          }}
        />
      </View>
    );
    actions = submitButton(addWalletCopy.name.submit, addWalletCopy.name.adding);
  } else if (step.kind === 'watch') {
    title = addWalletCopy.watch.title;
    const ready = recipient.kind === 'ready' ? recipient : null;
    const offlineName =
      services.connectivity.get().offline && /[.]/.test(address) && ready === null;
    const problem =
      recipient.kind === 'typo'
        ? addWalletCopy.watch.typo
        : recipient.kind === 'invalid'
          ? addWalletCopy.watch.invalid
          : recipient.kind === 'name-problem'
            ? recipient.problem.kind === 'no-address'
              ? addWalletCopy.watch.nameNotFound
              : recipient.problem.kind === 'unusual'
                ? sendCopy.status.unusualName
                : sendCopy.status.nameUnconfirmed
            : null;
    const mismatch = ready?.status.kind === 'clipboard-mismatch';
    body = (
      <View style={styles.body}>
        <AppText color="secondary">{addWalletCopy.watch.line}</AppText>
        <TextField
          label={addWalletCopy.watch.label}
          value={address}
          onChangeText={(text) => {
            setAddress(text);
            setChecked(false);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          {...(problem === null ? { helper: addWalletCopy.watch.helper } : { error: problem })}
          trailing={
            <View style={styles.fieldButtons}>
              {renderScanner === undefined ? null : (
                <FieldButton
                  icon="scan"
                  label={addWalletCopy.watch.scan}
                  onPress={() => {
                    setStep({ kind: 'watchScan' });
                  }}
                  testID="watch-scan"
                />
              )}
              <FieldButton
                icon="clipboard"
                label={addWalletCopy.watch.paste}
                onPress={() => {
                  void services.platform.readText().then((text) => {
                    setAddress(text.trim());
                  });
                }}
              />
            </View>
          }
          testID="watch-address"
        />
        {recipient.kind === 'looking-up' ? (
          <View style={styles.looking}>
            <Spinner size={theme.size['icon-md']} />
            <AppText variant="callout" color="secondary">
              {addWalletCopy.watch.lookingUp}
            </AppText>
          </View>
        ) : null}
        {offlineName ? (
          <AppText variant="callout" color="secondary" testID="watch-offline">
            {addWalletCopy.watch.offlineName}
          </AppText>
        ) : null}
        {mismatch ? (
          <>
            <ResultLine
              tone="warning"
              title={sendCopy.checks.caution}
              message={sendCopy.status.clipboard}
              icon="alert"
              testID="watch-clipboard"
            />
            <Checkbox
              label={sendCopy.status.clipboardCheck}
              checked={checked}
              onChange={setChecked}
              testID="watch-clipboard-check"
            />
          </>
        ) : null}
      </View>
    );
    actions = (
      <Button
        label={addWalletCopy.watch.continue}
        state={ready === null || (mismatch && !checked) ? 'disabled' : 'default'}
        onPress={() => {
          if (ready === null) return;
          const valid = ready.name !== null ? sanitizeDappText(ready.name, 24) : '';
          goTo(
            { kind: 'watchCheck', address: ready.address, resolvedFrom: ready.name },
            valid !== '' ? valid : defaultNameFor('Watched', takenNames(wallets)),
          );
        }}
        testID="watch-continue"
      />
    );
  } else if (step.kind === 'watchScan') {
    title = addWalletCopy.watch.scanTitle;
    body = (
      <View style={styles.body}>
        {renderScanner?.({
          onAddress: (scanned) => {
            setAddress(scanned);
            setStep({ kind: 'watch' });
          },
          onPaste: () => {
            setStep({ kind: 'watch' });
          },
        })}
      </View>
    );
  } else if (step.kind === 'watchCheck') {
    title = addWalletCopy.watch.checkTitle;
    body = (
      <View style={styles.body}>
        <AppText variant="footnote" color="secondary" accessibilityLiveRegion="polite">
          {addWalletCopy.watch.step}
        </AppText>
        <View style={styles.addressCard}>
          <AddressBlock address={step.address} testID="watch-address-full" />
        </View>
        {step.resolvedFrom === null ? null : (
          <AppText variant="footnote" color="secondary" testID="watch-resolved">
            {addWalletCopy.watch.resolved(sanitizeDappText(step.resolvedFrom, 64))}
          </AppText>
        )}
        <NameField
          value={name}
          onChangeText={(text) => {
            setName(text);
            setSubmitError(null);
          }}
          check={check}
          submitError={submitError}
          onSubmit={() => {
            void submitName();
          }}
        />
        <ResultLine
          tone="info"
          title={addWalletCopy.watch.cannotSend}
          message=""
          icon="info"
          testID="watch-cannot-send"
        />
      </View>
    );
    actions = submitButton(addWalletCopy.name.submit, addWalletCopy.name.adding);
  } else if (step.kind === 'importWarning') {
    title = addWalletCopy.import.title;
    body = (
      <View style={styles.body}>
        {notice === null ? null : (
          <ResultLine tone="danger" title={notice} message="" icon="alert" testID="import-notice" />
        )}
        {(
          [
            ['key', addWalletCopy.import.keptHere],
            ['shield', addWalletCopy.import.notCovered],
            ['eyeOff', addWalletCopy.import.control],
          ] as const
        ).map(([icon, text]) => (
          <View key={text} style={styles.point}>
            <Icon name={icon} size={theme.size['icon-md']} color={theme.color.text.primary} />
            <AppText color="secondary" style={styles.pointText}>
              {text}
            </AppText>
          </View>
        ))}
      </View>
    );
    actions = (
      <View style={styles.actions}>
        <Button
          label={addWalletCopy.import.continue}
          state={running ? 'loading' : 'default'}
          onPress={() => {
            void beginImport();
          }}
          testID="import-continue"
        />
        <Button
          label={addWalletCopy.import.cancel}
          variant="ghost"
          onPress={close}
          testID="import-cancel"
        />
      </View>
    );
  } else {
    title = addWalletCopy.name.title;
    body = (
      <View style={styles.body}>
        <AppText color="secondary">{addWalletCopy.name.line}</AppText>
        <View style={styles.addressCard}>
          <AddressBlock address={step.address} testID="import-address" />
        </View>
        <NameField
          value={name}
          onChangeText={(text) => {
            setName(text);
            setSubmitError(null);
          }}
          check={check}
          submitError={submitError}
          onSubmit={() => {
            void submitName();
          }}
        />
      </View>
    );
    actions = submitButton(addWalletCopy.name.submit, addWalletCopy.import.importing);
  }

  return (
    <Sheet
      visible={visible}
      title={title}
      step={depth[step.kind]}
      onDismiss={close}
      onBack={back}
      detent="content"
      {...(actions === null ? {} : { actions })}
      testID="add-wallet-sheet"
    >
      {body}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['4'] },
  addressCard: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    padding: theme.space['4'],
  },
  list: { gap: theme.space['2'] },
  actions: { gap: theme.space['3'] },
  looking: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  fieldButtons: { flexDirection: 'row', alignItems: 'center', gap: theme.space['2'] },
  point: { alignItems: 'flex-start', flexDirection: 'row', gap: theme.space['3'] },
  pointText: { flex: 1 },
});
