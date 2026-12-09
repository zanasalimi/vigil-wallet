import { Platform } from 'react-native';

import { theme } from '../theme';

/** Auto-dismiss time for toasts and snackbars (components.md). */
export const toastDurationMs = 4000;

/** Toasts with an action, or read by a screen reader, need more time than a glance takes. */
export const toastExtendedDurationMs = 10000;

/** Loads faster than this never show a skeleton, so quick responses do not flash (components.md). */
export const skeletonDelayMs = 150;

/** How long a hold must last before it signs (motion.md). */
export const holdDurationMs = theme.motion.duration['hold-to-confirm'];

/** Filled controls have no lighter step to move to, so a press dims them instead. */
export const pressedDim = 0.88;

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

/** Opacity of the progress fill drawn over a hold button. */
export const holdFillOpacity = 0.18;

/** Fill shown when a hold button is previewed mid-hold. */
export const holdPreviewProgress = 0.6;

/** One slow breath of the skeleton shimmer, in either direction. */
export const skeletonPulseMs = 1400;

/** Horizontal travel of the error shake, in points. */
export const shakeDistance = 6;

/** Share of a row's width a swipe must cover before revoke is armed. */
export const swipeArmFraction = 0.4;

/** Travel before a touch counts as a swipe rather than a tap or a scroll (motion.md). */
export const swipeSlop = 8;

/** Share of the window a medium sheet covers. */
export const sheetMediumFraction = 0.5;

/** A drag past this share of the sheet's height, or a fast fling, dismisses it. */
export const sheetDismissFraction = 0.25;

/** Downward speed in points per millisecond that counts as a dismissing fling. */
export const sheetFlingVelocity = 1;
