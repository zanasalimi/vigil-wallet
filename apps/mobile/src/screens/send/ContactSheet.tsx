import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getAddress } from 'viem';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { HoldButton } from '../../components/HoldButton';
import { Icon } from '../../components/Icon';
import { MorphButton, type MorphPhase } from '../../components/MorphButton';
import { useReducedMotion } from '../../components/useReducedMotion';
import { Identicon } from '../../components/Identicon';
import { identiconSizes } from '../../components/metrics';
import { Row } from '../../components/Row';
import { Sheet } from '../../components/Sheet';
import { TextField } from '../../components/TextField';
import { sendCopy } from '../../copy/send';
import {
  characterCount,
  cleanContactText,
  maxContactName,
  maxContactNote,
} from '../../store/persona';
import { theme } from '../../theme';

const copy = sendCopy.contacts;

// The kit shows Saving for 800 ms, then Saved for a moment, before the sheet closes.
const savingMs = 800;
const savedMs = 100;

export interface ContactSheetProps {
  visible: boolean;
  /** `edit` opens a saved contact; its address stays as it is. */
  mode: 'save' | 'edit';
  address: string;
  /** What a saved contact holds now. */
  initial?: { name: string; note?: string };
  /** The saved address a new one imitates. Only a new contact is held back for it. */
  lookalike: { label: string } | null;
  /** Why the store refused the last save, in words. */
  problem?: string;
  onSave: (value: { name: string; note: string }) => void;
  onRemove?: () => void;
  onDismiss: () => void;
}

function shortAddress(address: string): string {
  const shown = getAddress(address);
  return `${shown.slice(0, 6)}\u2026${shown.slice(-4)}`;
}

/** Names an address and keeps it in the address book, or changes or removes one already there. */
export function ContactSheet({
  visible,
  mode,
  address,
  initial,
  lookalike,
  problem,
  onSave,
  onRemove,
  onDismiss,
}: ContactSheetProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const cleanName = cleanContactText(name);
  const cleanNote = cleanContactText(note);
  const length = characterCount(cleanName);
  const tooLong = length > maxContactName;
  const unchanged =
    mode === 'edit' && cleanName === (initial?.name ?? '') && cleanNote === (initial?.note ?? '');
  const ready = length > 0 && !tooLong && !unchanged;
  const held = mode === 'save' ? lookalike : null;
  const nameError = tooLong ? copy.nameTooLong(maxContactName) : problem;
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<MorphPhase>('idle');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
    },
    [],
  );
  // A refusal from the store leaves the sheet open, so the button is ready to try again.
  useEffect(() => {
    if (problem !== undefined) setPhase('idle');
  }, [problem]);
  // A hold already shows its own progress, so only the tap path morphs.
  const saveNow = () => {
    onSave({ name: cleanName, note: cleanNote });
  };
  const save = () => {
    const value = { name: cleanName, note: cleanNote };
    if (reduced) {
      onSave(value);
      return;
    }
    setPhase('busy');
    timers.current.push(
      setTimeout(() => {
        setPhase('done');
        timers.current.push(
          setTimeout(() => {
            onSave(value);
          }, savedMs),
        );
      }, savingMs),
    );
  };

  return (
    <Sheet
      visible={visible}
      title={mode === 'edit' ? copy.editTitle : copy.saveTitle}
      onDismiss={onDismiss}
      testID="contact-sheet"
      actions={
        <View style={styles.actions}>
          {held === null ? (
            <MorphButton
              phase={phase}
              labels={{
                idle: copy.save,
                busy: copy.saving,
                done: copy.savedLabel,
                error: copy.saveFailed,
              }}
              {...(ready ? {} : { disabled: {} })}
              onPress={save}
              testID="contact-save"
            />
          ) : (
            <HoldButton
              label={copy.saveAnyway}
              verb={copy.saveAnywayVerb}
              confirmedLabel={copy.saving}
              variant="destructive"
              state={ready ? 'default' : 'disabled'}
              onConfirm={saveNow}
              testID="contact-hold"
            />
          )}
          {mode === 'edit' && onRemove !== undefined ? (
            <Row
              variant="setting"
              title={copy.remove}
              leading={
                <Icon
                  name="delete"
                  size={theme.size['icon-md']}
                  color={theme.color.status.danger}
                />
              }
              destructive
              onPress={onRemove}
              testID="contact-remove"
            />
          ) : null}
        </View>
      }
    >
      <View style={styles.body}>
        <View style={styles.address}>
          <Identicon
            address={getAddress(address)}
            size={identiconSizes.card}
            testID="contact-identicon"
          />
          <View style={styles.addressText}>
            <AppText variant="callout" weight="600" style={styles.mono} testID="contact-address">
              {shortAddress(address)}
            </AppText>
            <AppText variant="footnote" color="secondary">
              {copy.sameEverywhere}
            </AppText>
          </View>
        </View>

        {held === null ? null : (
          <Banner
            variant="danger"
            title={copy.lookalike(held.label)}
            message={copy.lookalikeBody(held.label)}
            testID="contact-lookalike"
          />
        )}

        <View style={styles.field}>
          <Label text={copy.name} />
          <TextField
            label={copy.name}
            value={name}
            onChangeText={setName}
            placeholder={copy.name}
            icon="user"
            autoCapitalize="words"
            autoCorrect={false}
            {...(nameError === undefined
              ? { helper: length === 0 ? copy.nameHelp : copy.nameCount(length, maxContactName) }
              : { error: nameError })}
            testID="contact-name"
          />
        </View>

        <View style={styles.field}>
          <Label text={copy.note} />
          <TextField
            label={copy.note}
            value={note}
            onChangeText={(next) => {
              setNote(next.slice(0, maxContactNote));
            }}
            placeholder={copy.notePlaceholder}
            icon="edit"
            autoCapitalize="sentences"
            testID="contact-note"
          />
        </View>
      </View>
    </Sheet>
  );
}

/** The kit sets the field's name above it; the field itself already carries it for a screen reader. */
function Label({ text }: { text: string }) {
  return (
    <AppText
      variant="footnote"
      weight="600"
      color="tertiary"
      style={styles.label}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {text}
    </AppText>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['4'] },
  actions: { gap: theme.space['2'] },
  address: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  addressText: { flex: 1, gap: theme.space['0.5'] },
  mono: { fontVariant: ['tabular-nums'] },
  field: { gap: theme.space['1'] },
  label: { paddingHorizontal: theme.space['1.5'] },
});
