import { Platform } from 'react-native';

import { theme } from '../theme';

/** How long the iOS capsule stays, and the Android snackbar, which the kit holds 800 ms longer. */
export const toastCapsuleMs = 2600;
export const toastSnackbarMs = 3400;

/** A toast the finger let go of without dismissing it waits this long before leaving. */
export const toastResumeMs = 2500;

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

/** One pass of the skeleton's light across its width, then straight round again. */
export const skeletonSweepMs = 1400;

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

// Sizes the design kit draws that design-system/tokens.json has no entry for yet.

/** Round plate holding the icon of a banner, and of a dialog. */
export const bannerDisc = 40;
export const dialogDisc = 48;
/** Round icon buttons: the regular one and the small one used in banners and sheet headers. */
export const iconButtonSize = 44;
export const iconButtonSmall = 36;
export const chipHeight = 38;
/** A chip that starts with a logo or avatar insets that picture by this much. */
export const chipPictureInset = 6;
export const dialogWidth = 290;
/** A list row on its own, as opposed to one inside a card (`row-min`). */
export const rowTallHeight = 68;
/** The grabber's tap area at the top of a sheet. */
export const sheetGrabHeight = 22;
/** Android's grabber is slightly smaller than iOS's. */
export const sheetHandleMaterial = { width: 32, height: 4 } as const;
/** The Android navigation bar above the system inset, with its icon pill and icon. */
export const navBarHeight = 72;
export const navBarMinInset = 16;
export const navIndicator = { width: 64, height: 32 } as const;
export const navIconSize = 24;
/** The iOS toast starts as the Dynamic Island and grows to a capsule. */
export const island = {
  closed: { width: 124, height: 36 },
  open: { width: 354, height: 64 },
  /** Gap from the screen's top edge on a phone that has the island. */
  top: 11,
  /** A phone whose top inset is at least this has the island; the toast hangs below the notch otherwise. */
  minInset: 51,
  /** Inner padding of the open capsule. */
  padding: 10,
  /** The status disc inside the open capsule. */
  disc: 40,
  /** The capsule never gets closer than this to the side of the screen. */
  margin: 16,
} as const;
/** The Android snackbar's height floor and its text action. */
export const snackbar = { minHeight: 56, actionHeight: 40, actionRadius: 12 } as const;

/** The glyph inside a dialog's icon disc. */
export const dialogIconSize = 24;
/** The Android dialog's text buttons are 40 high, a little under the platform's 48 touch target. */
export const dialogTextButtonHeight = 40;
/** The iOS dialog's inner padding, and the room between its text and its buttons. */
export const dialogPadding = { top: 22, side: 20, bottom: 16 } as const;
export const dialogActionsGap = 18;

/** A settings row inside a grouped card is a little shorter than a list row on its own. */
export const rowSettingHeight = 58;
/** A list row's touch area reaches this far past its content on each side, so the content lines up with the screen gutter. */
export const rowBleed = 10;
