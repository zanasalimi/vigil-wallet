import { Platform } from 'react-native';

import { theme } from '../theme';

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
export const amountLineHeight = 68;
export const amountLineHeightCompact = 54;
/** Height of one key and of the pill under the amount. */
export const padKeyHeight = 60;
export const padKeyHeightCompact = 50;
export const altPillHeight = 34;

/** The small identicon beside a recipient who has been found, as drawn in the kit. */
export const identiconSmall = 32;

/** The guardian's identicon in the footer of a vault card, as the kit draws it. */
export const identiconCard = 22;

/** Shortest footer of a vault card, so a card with a button and one without are as tall. */
export const vaultFooterMin = 34;

/** The identicon sizes the kit draws: the chip, the pill and the menu, the found address, the Settings card and the wallet detail. */
export const identiconSizes = {
  guardian: 22,
  chip: 24,
  menu: 32,
  found: 40,
  card: 44,
  detail: 64,
} as const;
export type IdenticonSize = (typeof identiconSizes)[keyof typeof identiconSizes];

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
/** A plated row: the 68 point row with the kit's 4 points of plate above and below it. */
export const rowPlateHeight = 76;
/** Rows inside a card that is a row group of its own, such as the review card. */
export const rowDenseHeight = 60;
/** The grabber's tap area at the top of a sheet. */
export const sheetGrabHeight = 22;
/** Android's grabber is slightly smaller than iOS's. */
export const sheetHandleMaterial = { width: 32, height: 4 } as const;
/** The navigation bar keeps at least this much below its icons, even with no system inset. */
export const navBarMinInset = 16;
const gestureInsetMax = 24;
/**
 * Gesture navigation reports 16 to 24 below the bar; the kit reserves 16 for it, so anything up
 * to 24 counts as 16. Three-button navigation and the iPhone home indicator are taller and stay.
 */
export function navBarInset(bottom: number): number {
  return bottom <= gestureInsetMax ? navBarMinInset : bottom;
}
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
  /** The green check badge on the logo tile's corner, with the black ring that cuts it out. */
  badge: { size: 20, ring: 2.5, offset: 3, glyph: 14 },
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
/** The wallet row on the Settings card: the kit's 68 point row inside 6 points of card padding. */
export const rowContactHeight = 68;
/** Line heights inside a settings card, which sets its title and its note tighter than a list does. */
export const rowSettingLines = { title: 20, subtitle: 16 } as const;
/** A list row's touch area reaches this far past its content on each side, so the content lines up with the screen gutter. */
export const rowBleed = 10;

/** The logo of a token in a list, and the network badge on its corner, as drawn in the kit. */
export const tokenLogoSize = 44;
export const tokenBadgeSize = 18;
export const tokenBadgeOverhang = 3;
export const tokenBadgeRing = 2.5;
/** The status dot on a flagged approval's logo: 20 points, 4 past the corner, with the same ring. */
export const statusDotSize = 20;
export const statusDotOverhang = 4;
/** The 32 point variant, used in the pill that names the asset being sent. */
export const tokenLogoSizeSmall = 32;
export const tokenBadgeSizeSmall = 14;
export const tokenBadgeOverhangSmall = 2;
export const tokenBadgeRingSmall = 2;

export const badgeIconSize = 14;

// The 24 point logo beside the title in a token's bar, and the 56 point logo of its page.
export const tokenLogoSizeBar = 24;
export const tokenBadgeSizeBar = 11;
export const tokenBadgeOverhangBar = 1;
export const tokenBadgeRingBar = 1.5;
export const tokenLogoSizeHero = 56;
// The 40 point logo tile of the island toast, which carries a check badge instead of a network one.
export const tokenLogoSizeToast = 40;
export const tokenBadgeSizeToast = 16;
export const tokenBadgeOverhangToast = 2;
export const tokenBadgeRingToast = 2;
export const tokenBadgeSizeHero = 22;
export const tokenBadgeOverhangHero = 4;
export const tokenBadgeRingHero = 3;

/** The balance on Home: tracking and line box in em of its font size, and the symbol's share of it. */
export const balanceTracking = -0.05;
export const balanceLine = 1.12;
export const balanceSymbolScale = 0.62;

/** The status badge: a 26 point pill set at 12.5. */
export const badgeHeight = 26;

/** Room between the header row and the balance on Home. */
export const heroTop = 14;

/** Home's rhythm from the kit: the header row, the room above the tiles and under them. */
export const homeHeaderHeight = 60;
export const homeTilesTop = 26;
export const homeSectionGap = 22;
/** Gap under a banner before the tabs. */
export const homeBannerGap = 18;
/** A banner above the tiles leaves 14 before them, and 22 sits between it and the balance. */
export const homeBannerAboveGap = 14;
/** Where the eyes of the pull-to-refresh sit below the top of the page: 6 on both platforms in the kit. */
export const pullIndicatorTop = 6;
/** The unread dot on the bell, its ring and where it sits in the button. */
export const pipSize = 8;
export const pipRing = 2.5;
export const pipTop = 9;
export const pipRight = 10;

/** The bar under the chosen tab, a little thicker than the hairline it sits on. */
export const underlineBarHeight = 2.5;

/** The box the kit centres the line under the recipient field in, so a result or a hint fits without the lists below jumping. */
export const recipientHintHeight = 52;
