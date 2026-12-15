import { Platform } from 'react-native';

import { theme } from '../theme';

/** Auto-dismiss time for toasts and snackbars (components.md). */
export const toastDurationMs = 4000;

/** Toasts with an action, or read by a screen reader, need more time than a glance takes. */
export const toastExtendedDurationMs = 8000;

/** Loads faster than this never show a skeleton, so quick responses do not flash (components.md). */
export const skeletonDelayMs = 150;

/** How long a hold must last before it signs (motion.md). */
export const holdDurationMs = theme.motion.duration['hold-to-confirm'];

/** Smallest touch target on the running platform. */
export function minTouchTarget(): number {
  return Platform.OS === 'android' ? theme.size['touch-min-android'] : theme.size['touch-min-ios'];
}

/** Extends a short control's touch area to the platform minimum without changing how it looks. */
export function hitSlopFor(height: number): {
  top: number;
  bottom: number;
  left: number;
  right: number;
} {
  const slop = Math.max(0, Math.ceil((minTouchTarget() - height) / 2));
  return { top: slop, bottom: slop, left: slop, right: slop };
}

/** Opacity of the progress fill drawn over a hold button: a faint wash, heavier on red. */
export const holdFillOpacity = { primary: 0.1, destructive: 0.18 } as const;

/** Fill shown when a hold button is previewed mid-hold. */
export const holdPreviewProgress = 0.6;

/** One slow breath of the skeleton shimmer, in either direction. */
export const skeletonPulseMs = 1400;

/** Share of a row's width a swipe must cover before revoke is armed. */
export const swipeArmFraction = 0.4;

/** The amount being typed on the send screen: bigger than any display token, as drawn in the kit. */
export const amountFontSize = 64;
export const amountLineHeight = 68;
/** Height of one key and of the pill under the amount. */
export const padKeyHeight = 60;
export const altPillHeight = 34;

/** The small identicon beside a recipient who has been found, as drawn in the kit. */
export const identiconSmall = 32;

/** Room the native password field needs for its fields, strength meter and submit button. */
export const secretFieldHeight = theme.size['touch-min-android'] * 5;
