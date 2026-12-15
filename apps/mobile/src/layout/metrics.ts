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

/** Room below a pinned footer's button: the system inset, never less than the gutter. */
export function footerInset(bottomInset: number): number {
  return Math.max(bottomInset, theme.space['4']);
}

/** Scroll content ends above the floating tab bar by its measured height, never a fixed number. */
export function clearanceAboveTabBar(barHeight: number, bottomInset: number): number {
  return barHeight + bottomInset + theme.space['6'];
}
