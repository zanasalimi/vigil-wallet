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
  | 'sign_fallback'
  | 'erase'
  /** Checks the open persona's password and answers `done`, for a sensitive action the app guards. */
  | 'confirm';

/** The submit button's text by key; the words are compiled into the native side. */
export type SecretSubmitLabel = 'unlock' | 'continue' | 'next' | 'done' | 'erase';

export type SecretOutcome =
  | { outcome: 'unlocked'; mustSetPassword: boolean }
  | { outcome: 'locked_out'; remainingMs: number }
  | {
      outcome:
        'wrong' | 'weak' | 'mismatch' | 'different_required' | 'done' | 'cancelled' | 'failed';
    };

/** Sent only on the set, confirm and second-password steps, to enable their Next button. */
export interface SecretFieldState {
  empty: boolean;
}

export interface VigilSecretFieldProps {
  purpose: SecretPurpose;
  submitLabel: SecretSubmitLabel;
  /**
   * Asks for the password twice in one native field, with the strength meter and the rule list,
   * and sends both to the signer. The two are compared natively, so only an outcome comes back.
   */
  repeat?: boolean;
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
  return { empty: !isRecord(raw) || raw['empty'] !== false };
}

/** Only whether a submit is running. */
export function parseSubmitting(raw: unknown): boolean {
  return isRecord(raw) && raw['submitting'] === true;
}

interface NativeProps {
  purpose: SecretPurpose;
  submitLabel: SecretSubmitLabel;
  repeat: boolean;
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
  repeat = false,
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
      repeat={repeat}
      style={style}
      onState={(event) => onState?.(parseSecretState(event.nativeEvent))}
      onResult={(event) => onResult?.(parseSecretOutcome(event.nativeEvent))}
      onSubmitting={(event) => onSubmitting?.(parseSubmitting(event.nativeEvent))}
    />
  );
}
