import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

export type HapticEvent =
  'selection' | 'primary-press' | 'success' | 'warning' | 'error' | 'hold-complete';

type Pulse = () => Promise<void>;

// One row of the haptics table in design-system/motion.md per event. Android's weak
// motors turn selection ticks into buzz, so selection is silent there.
const ios: Readonly<Record<HapticEvent, Pulse>> = {
  selection: () => Haptics.selectionAsync(),
  'primary-press': () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  error: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
  'hold-complete': () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
};

const android: Readonly<Record<HapticEvent, Pulse | null>> = {
  selection: null,
  'primary-press': () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm),
  success: () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm),
  warning: () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject),
  error: () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject),
  'hold-complete': () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Long_Press),
};

/** Fires the platform haptic for an outcome. Feedback is a courtesy and never blocks the action. */
export function haptic(event: HapticEvent): void {
  const pulse = Platform.OS === 'android' ? android[event] : ios[event];
  // A device without a haptic engine rejects; the action it confirms has already happened.
  pulse?.().catch(() => undefined);
}
