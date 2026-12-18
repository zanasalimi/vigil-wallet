import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType } from 'react';
import type { NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native';

/** What submitting the field does. The work happens natively; only the outcome comes back. */
export type SecretPurpose =
  | 'unlock'
  | 'set'
  | 'confirm_set'
  | 'change'
  | 'second'
  /** Asks for the current password, then a new one twice, and changes it when all three are right. */
  | 'replace'
  | 'sign_fallback'
  | 'erase'
  /** Checks the open persona's password and answers `done`, for a sensitive action the app guards. */
  | 'confirm'
  /** The password of a backup file, kept natively for the save that follows. */
  | 'backup_file';

/** The submit button's text by key; the words are compiled into the native side. */
export type SecretSubmitLabel =
  'unlock' | 'continue' | 'next' | 'done' | 'erase' | 'set' | 'change' | 'second';

/** Which words the new password's first entry carries as its placeholder. */
export type SecretPlaceholder = 'new' | 'second';

export type SecretOutcome =
  | { outcome: 'unlocked'; mustSetPassword: boolean }
  | { outcome: 'locked_out'; remainingMs: number }
  | {
      outcome:
        'wrong' | 'weak' | 'mismatch' | 'different_required' | 'done' | 'cancelled' | 'failed';
    };

/** The strength of a backup password, 0 to 4, the most the page learns about what was typed. */
export type BackupScore = 0 | 1 | 2 | 3 | 4;

/** Sent on the set, confirm, second-password and backup steps, to enable their button. */
export interface SecretFieldState {
  empty: boolean;
  /** Only on the backup password step. */
  score?: BackupScore;
}

export interface VigilSecretFieldProps {
  purpose: SecretPurpose;
  /** Absent on the backup password step, whose own button raises `submitSignal` instead. */
  submitLabel?: SecretSubmitLabel;
  /** Raise it (1, 2, ...) to submit what is typed, for a page that draws its own button. */
  submitSignal?: number;
  /**
   * Asks for the password twice in one native field, with the strength meter and the rule list,
   * and sends both to the signer. The two are compared natively, so only an outcome comes back.
   */
  repeat?: boolean;
  /** Adds the rule that the password must differ from the main one. The core enforces it on submit. */
  different?: boolean;
  /** The first entry's placeholder; defaults to the new-password words. */
  placeholder?: SecretPlaceholder;
  onState?: (state: SecretFieldState) => void;
  onResult?: (result: SecretOutcome) => void;
  /** True from the moment a submit starts until its outcome arrives, for a spinner. No text, no length. */
  onSubmitting?: (submitting: boolean) => void;
  style?: StyleProp<ViewStyle>;
}

const plainOutcomes = new Set([
  'wrong',
  'weak',
  'mismatch',
  'different_required',
  'done',
  'cancelled',
  'failed',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Rebuilds the event from the fields the contract allows, so nothing else the native side might
 * attach reaches the app. Anything malformed reads as a failure.
 */
export function parseSecretOutcome(raw: unknown): SecretOutcome {
  const failed: SecretOutcome = { outcome: 'failed' };
  if (!isRecord(raw) || typeof raw['outcome'] !== 'string') return failed;
  const outcome = raw['outcome'];
  if (outcome === 'unlocked') {
    const must = raw['mustSetPassword'];
    return typeof must === 'boolean' ? { outcome, mustSetPassword: must } : failed;
  }
  if (outcome === 'locked_out') {
    const remaining = raw['remainingMs'];
    return typeof remaining === 'number' && Number.isFinite(remaining) && remaining >= 0
      ? { outcome, remainingMs: remaining }
      : failed;
  }
  if (plainOutcomes.has(outcome)) return { outcome } as SecretOutcome;
  return failed;
}

/** Only emptiness; a malformed state reads as empty, which keeps a Next button off. */
export function parseSecretState(raw: unknown): SecretFieldState {
  const empty = !isRecord(raw) || raw['empty'] !== false;
  const score = isRecord(raw) ? raw['score'] : undefined;
  return typeof score === 'number' && Number.isInteger(score) && score >= 0 && score <= 4
    ? { empty, score: score as BackupScore }
    : { empty };
}

/** Only whether a submit is running. */
export function parseSubmitting(raw: unknown): boolean {
  return isRecord(raw) && raw['submitting'] === true;
}

interface NativeProps {
  purpose: SecretPurpose;
  submitLabel?: SecretSubmitLabel | undefined;
  submitSignal: number;
  repeat: boolean;
  different: boolean;
  placeholder: SecretPlaceholder;
  onState: (event: NativeSyntheticEvent<unknown>) => void;
  onResult: (event: NativeSyntheticEvent<unknown>) => void;
  onSubmitting: (event: NativeSyntheticEvent<unknown>) => void;
  style?: StyleProp<ViewStyle>;
}

let nativeField: ComponentType<NativeProps> | null | undefined;

function field(): ComponentType<NativeProps> | null {
  if (nativeField === undefined) {
    nativeField =
      requireOptionalNativeModule('VigilSigner') === null
        ? null
        : requireNativeView<NativeProps>('VigilSigner');
  }
  return nativeField;
}

/**
 * `VigilSecretField`: the native password field. It owns the characters, the rules, the
 * strength meter and the submit; this component only chooses the purpose and the button's text
 * by key and receives outcomes. Renders nothing in a build without the native signer.
 */
export function VigilSecretField({
  purpose,
  submitLabel,
  submitSignal = 0,
  repeat = false,
  different = false,
  placeholder = 'new',
  onState,
  onResult,
  onSubmitting,
  style,
}: VigilSecretFieldProps): React.JSX.Element | null {
  const Field = field();
  if (Field === null) return null;
  return (
    <Field
      purpose={purpose}
      submitLabel={submitLabel}
      submitSignal={submitSignal}
      repeat={repeat}
      different={different}
      placeholder={placeholder}
      style={style}
      onState={(event) => onState?.(parseSecretState(event.nativeEvent))}
      onResult={(event) => onResult?.(parseSecretOutcome(event.nativeEvent))}
      onSubmitting={(event) => onSubmitting?.(parseSubmitting(event.nativeEvent))}
    />
  );
}
