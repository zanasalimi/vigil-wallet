import { guardianDimensions } from '../components/guardian';
import { isCompactHeight } from '../layout/metrics';
import { theme } from '../theme';

/**
 * Where the kit puts the top of the lock face and the bottom of the last row, measured from the
 * screen edge and not from the safe area, so the page sits in the same place on every device.
 */
export const lockEdge = {
  regular: { top: 92, bottom: 36 },
  compact: { top: 60, bottom: 20 },
} as const;

/** How long the eyes stay amber after a wrong password before they settle back, as in the kit. */
export const lockWarnMs = 900;

/** At this font scale or a compact window the face hides while the keyboard is open (R8). */
export const lockKeyboardScale = 1.5;

export function lockFaceSize(windowHeight: number): 'lg' | 'compact' {
  return isCompactHeight(windowHeight) ? 'compact' : 'lg';
}

/** Top edge of the face on the lock screen, so the splash can land the mark on it. */
export function lockFaceTop(insetTop: number, size: 'lg' | 'compact' = 'lg'): number {
  const edge = lockEdge[size === 'compact' ? 'compact' : 'regular'].top;
  return Math.max(edge, insetTop + theme.space['2']);
}

/** Space left between the safe area and the face once the kit's edge distance is kept. */
export function lockFaceOffset(insetTop: number, size: 'lg' | 'compact' = 'lg'): number {
  return lockFaceTop(insetTop, size) - insetTop;
}

/** Space left under the last row, as above. */
export function lockBottomOffset(insetBottom: number, size: 'lg' | 'compact' = 'lg'): number {
  const edge = lockEdge[size === 'compact' ? 'compact' : 'regular'].bottom;
  return Math.max(theme.space['2'], edge - insetBottom);
}

/**
 * How far the splash mark rises, from the window centre to the face slot's centre. Positive is
 * downwards, so the usual answer is negative.
 */
export function splashRise(
  windowHeight: number,
  insetTop: number,
  size: 'lg' | 'compact' = 'lg',
): number {
  const { height } = guardianDimensions(size);
  return lockFaceTop(insetTop, size) + height / 2 - windowHeight / 2;
}
