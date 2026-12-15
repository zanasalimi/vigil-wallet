import { guardianDimensions } from '../components/guardian';
import { theme } from '../theme';

/** Distance from the bottom of the status area to the top of the lock face, ported from the kit. */
export const lockFaceOffset = theme.space['10'] - theme.space['2'];

/** Under this height the face shrinks to `md` and hides while the keyboard is open (R8). */
export const lockCompactHeight = 640;
export const lockKeyboardScale = 1.5;

export function lockFaceSize(windowHeight: number): 'lg' | 'md' {
  return windowHeight <= lockCompactHeight ? 'md' : 'lg';
}

/** Top edge of the face on the lock screen, so the splash can land the mark on it. */
export function lockFaceTop(insetTop: number): number {
  return insetTop + lockFaceOffset;
}

/**
 * How far the splash mark rises, from the window centre to the face slot's centre. Positive is
 * downwards, so the usual answer is negative.
 */
export function splashRise(
  windowHeight: number,
  insetTop: number,
  size: 'lg' | 'md' = 'lg',
): number {
  const { height } = guardianDimensions(size);
  return lockFaceTop(insetTop) + height / 2 - windowHeight / 2;
}
