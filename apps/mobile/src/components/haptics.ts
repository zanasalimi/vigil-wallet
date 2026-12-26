import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

export type HapticEvent =
  | 'selection'
  | 'toggle'
  | 'primary-press'
  | 'success'
  | 'warning'
  | 'error'
  | 'hold-tick'
  | 'soft'
  | 'swipe-armed'
  | 'swipe-disarmed';

type Pulse = () => Promise<void>;

// One row of the haptics table in design-system/motion.md per event. Android's weak
// motors turn selection ticks into buzz, so selection is silent there.
const ios: Readonly<Record<HapticEvent, Pulse>> = {
  selection: () => Haptics.selectionAsync(),
  toggle: () => Haptics.selectionAsync(),
  'primary-press': () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  error: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
  'hold-tick': () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft),
  soft: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft),
  'swipe-armed': () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid),
  'swipe-disarmed': () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft),
};

const android: Readonly<Record<HapticEvent, Pulse | null>> = {
  selection: null,
  toggle: () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm),
  'primary-press': () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm),
  success: () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm),
  warning: () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject),
  error: () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Reject),
  // A quarter tick is a soft touch on iOS; on Android the weak motors would turn four of them
  // into a buzz, so the kit skips it there.
  'hold-tick': null,
  soft: () => Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Clock_Tick),
  // The threshold constants (API 34) are not in this version of expo-haptics, so Android stays
  // silent here, which is also what the spec says for older releases.
  'swipe-armed': null,
  'swipe-disarmed': null,
};

/** Fires the platform haptic for an outcome. Feedback is a courtesy and never blocks the action. */
export function haptic(event: HapticEvent): void {
  const pulse = Platform.OS === 'android' ? android[event] : ios[event];
  // A device without a haptic engine rejects; the action it confirms has already happened.
  pulse?.().catch(() => undefined);
}
