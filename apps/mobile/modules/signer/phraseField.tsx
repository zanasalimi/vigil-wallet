import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { useState, type ComponentType } from 'react';
import type { NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native';

import { CaptureNotice } from './captureNotice';

/** All the page learns about the recovery phrase: how many words are in, and whether it can be sent. */
export interface PhraseFieldState {
  count: number;
  size: 12 | 24;
  complete: boolean;
  /** What the field needs to show everything, in points; 0 until it has been laid out. */
  height: number;
  /** The words cannot be kept out of screenshots, so the field masks them. */
  unprotected?: true;
}

export interface VigilPhraseFieldProps {
  onState?: (state: PhraseFieldState) => void;
  style?: StyleProp<ViewStyle>;
}

/** A bound on what a script can make the page lay out; the real field is well under it. */
const maxHeight = 4000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Only whole counts and a flag; anything else reads as an empty 12-word phrase. */
export function parsePhraseState(raw: unknown): PhraseFieldState {
  const empty: PhraseFieldState = { count: 0, size: 12, complete: false, height: 0 };
  if (!isRecord(raw)) return empty;
  const { count, size, complete, height } = raw;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 24)
    return empty;
  if (size !== 12 && size !== 24) return empty;
  const tall =
    typeof height === 'number' && Number.isInteger(height) && height >= 0 && height <= maxHeight;
  return {
    count,
    size,
    complete: complete === true && count === size,
    height: tall ? height : 0,
    ...(raw['unprotected'] === true ? { unprotected: true as const } : {}),
  };
}

interface NativeProps {
  onState: (event: NativeSyntheticEvent<unknown>) => void;
  style?: StyleProp<ViewStyle>;
}

let nativeField: ComponentType<NativeProps> | null | undefined;

function field(): ComponentType<NativeProps> | null {
  if (nativeField === undefined) {
    nativeField =
      requireOptionalNativeModule('VigilSigner') === null
        ? null
        : requireNativeView<NativeProps>('VigilSigner', 'PhraseFieldView');
  }
  return nativeField;
}

/**
 * `VigilPhraseField`: the native recovery-phrase field. It owns the words, the suggestions, the
 * paste and the clipboard wipe; the signer's `importPhrase` takes the words from it. This
 * component only places it and hears counts.
 */
export function VigilPhraseField({
  onState,
  style,
}: VigilPhraseFieldProps): React.JSX.Element | null {
  const [unprotected, setUnprotected] = useState(false);
  const Field = field();
  if (Field === null) return null;
  return (
    <>
      <Field
        style={style}
        onState={(event) => {
          const state = parsePhraseState(event.nativeEvent);
          if (state.unprotected) setUnprotected(true);
          onState?.(state);
        }}
      />
      {unprotected ? <CaptureNotice /> : null}
    </>
  );
}
