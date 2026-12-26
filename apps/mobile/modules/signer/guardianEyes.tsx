import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

/** The expressions the native eyes know, named as the app's guardian names them. */
export type EyesMood = 'idle' | 'happy' | 'warn' | 'sleep';

export interface VigilGuardianEyesProps {
  mood: EyesMood;
  width: number;
  height: number;
  testID?: string;
}

// The native view has no events and no prop but the mood. Whatever the eyes follow, such as a
// password being typed into the lock field, is joined natively and never passes through here.
interface NativeProps {
  mood: EyesMood;
  style: StyleProp<ViewStyle>;
  testID?: string | undefined;
  accessibilityElementsHidden: true;
  importantForAccessibility: 'no-hide-descendants';
}

let nativeEyes: ComponentType<NativeProps> | null | undefined;

function eyes(): ComponentType<NativeProps> | null {
  if (nativeEyes === undefined) {
    nativeEyes =
      requireOptionalNativeModule('VigilSigner') === null
        ? null
        : requireNativeView<NativeProps>('VigilSigner', 'GuardianEyesView');
  }
  return nativeEyes;
}

/** Whether this build draws the eyes natively. Without the signer there is no password field either. */
export function nativeEyesAvailable(): boolean {
  return eyes() !== null;
}

/**
 * `VigilGuardianEyes`: the guardian's eyes drawn by the signer, for the lock screen. They look
 * like the app's own guardian and, beside the lock field, turn to follow the password as it is
 * typed. Decorative: the screen's text says what they show. Renders nothing without the signer.
 */
export function VigilGuardianEyes({
  mood,
  width,
  height,
  testID,
}: VigilGuardianEyesProps): React.JSX.Element | null {
  const Eyes = eyes();
  if (Eyes === null) return null;
  return (
    <Eyes
      mood={mood}
      style={{ width, height }}
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
