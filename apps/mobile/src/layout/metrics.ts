import { Platform } from 'react-native';

import { theme } from '../theme';

export interface Insets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export type WindowClass = 'narrow' | 'standard' | 'medium' | 'expanded';
export type ColumnKind = 'screen' | 'sheet';

// Window classes from the spec: up to 360 dp is a fold's outer screen, 600 and up its inner one.
const standardFrom = 361;
const mediumFrom = 600;
const expandedFrom = 840;

/** Under this height a flow keeps its primary action pinned and shrinks decoration. */
const compactHeightBelow = 700;

const screenColumn = 560;
const sheetColumn = 480;

export function windowClassFor(width: number): WindowClass {
  if (width >= expandedFrom) return 'expanded';
  if (width >= mediumFrom) return 'medium';
  if (width >= standardFrom) return 'standard';
  return 'narrow';
}

export function isCompactHeight(height: number): boolean {
  return height < compactHeightBelow;
}

/** Screens cap at 560 dp; sheets, dialogs and the lock and password screens at 480 dp. */
export function maxContentWidth(kind: ColumnKind): number {
  return kind === 'screen' ? screenColumn : sheetColumn;
}

export function columnWidth(windowWidth: number, kind: ColumnKind): number {
  return Math.min(windowWidth, maxContentWidth(kind));
}

/** Both sides share one inset so the column stays centred under a cutout on either edge. */
export function sideInset(insets: Insets): number {
  return Math.max(insets.left, insets.right, theme.space['screen-gutter']);
}

/**
 * Where a page starts, from the top of the window. The kit starts every page under a status bar of
 * its own height, which is taller than many real ones, so the page never starts above that. On iOS
 * the kit's bar is the start even under a Dynamic Island: its inset (59 and up) sits below the island
 * and the clock, which end near 48, so following it only pushes every title lower than the kit. On
 * Android a taller inset (a tall punch hole) wins. A short window keeps only the system inset.
 */
export function pageTop(topInset: number, compactHeight: boolean): number {
  if (compactHeight) return topInset;
  if (Platform.OS !== 'android') return theme.size['status-bar-ios'];
  return Math.max(topInset, theme.size['status-bar-android']);
}

/** Room below a pinned footer's button: the system inset, never less than the clearance (the gutter by default). */
export function footerInset(bottomInset: number, clearance: number = theme.space['4']): number {
  return Math.max(bottomInset, clearance);
}

/**
 * Room under a sheet's last row: the kit's 40 from the screen edge, 28 on a short screen, and
 * never less than a gap of 8 clear of the system inset.
 */
export function sheetFooterInset(bottomInset: number, compactHeight: boolean): number {
  return Math.max(
    compactHeight ? theme.size['sheet-bottom-sm'] : theme.size['sheet-bottom'],
    bottomInset + theme.space['2'],
  );
}

/** Scroll content ends above the floating tab bar by its measured height, never a fixed number. */
export function clearanceAboveTabBar(barHeight: number, bottomInset: number): number {
  return barHeight + bottomInset + theme.space['6'];
}

export type SheetDetentKind = 'content' | 'medium' | 'large';

/** Largest a sheet may be: the window less the top inset and an 8 dp gap. */
export function sheetClamp(windowHeight: number, topInset: number): number {
  return windowHeight - topInset - theme.space['2'];
}

/**
 * Fixed height for a detent, or undefined when the sheet sizes itself to its content. On a compact
 * window `medium` is the same as `large`, since half of 640 dp holds almost nothing.
 */
export function sheetDetentHeight(
  detent: SheetDetentKind,
  windowHeight: number,
  topInset: number,
): number | undefined {
  if (detent === 'content') return undefined;
  const clamp = sheetClamp(windowHeight, topInset);
  if (detent === 'large' || isCompactHeight(windowHeight)) return clamp;
  return Math.min(windowHeight * 0.5, clamp);
}
