import { spring, theme, type SpringConfig } from '../theme';

// Every function here is a worklet so gesture handlers and animated styles can call it on the
// UI thread. The numbers come from the kit's physics, not from a library default.

/** Rubber band past a limit, like an iOS scroll view: always moves, never arrives. */
export function rubber(offset: number, limit: number, stiffness = 0.55): number {
  'worklet';
  if (offset === 0) return 0;
  return Math.sign(offset) * limit * (1 - 1 / ((Math.abs(offset) * stiffness) / limit + 1));
}

/**
 * Press depth from the measured height: small targets sink further, large ones feel heavier. A
 * target not yet measured is treated as 40 dp rather than the deepest press.
 */
export function pressDepth(height: number): number {
  'worklet';
  const measured = height > 0 ? height : 40;
  const depth = 1 - 2 / measured;
  return Math.min(
    theme.motion.press['scale-max'],
    Math.max(theme.motion.press['scale-min'], depth),
  );
}

/** Where a released drag is headed: its position plus a fifth of a second of its velocity. */
export function projectRelease(position: number, velocity: number): number {
  'worklet';
  return position + velocity * 0.2;
}

const heavyKneeShare = 0.65;
const heavyFall = 1.1;

/** Slide knob travel: 1:1 for the first 65%, then every point of finger moves it less. */
export function heavyDrag(raw: number, track: number): number {
  'worklet';
  const knee = heavyKneeShare * track;
  if (raw <= knee) return Math.max(0, raw);
  return knee + rubber(raw - knee, track - knee, heavyFall);
}

const swipeBounce = 12;

/**
 * Swipe row travel: resistance grows with the pull and the row never passes `limit`. The kit uses
 * 240 dp on a 390 dp row, which is about 0.6 of the row's width.
 */
export function swipeOffset(raw: number, limit = 240): number {
  'worklet';
  const left = Math.min(0, raw);
  const pulled = -limit * (1 - Math.exp(left / limit));
  return raw > 0 ? pulled + rubber(raw, swipeBounce) : pulled;
}

/**
 * Spring per edge of a stretching thumb. The edge in the direction of travel is the stiff one, so
 * it arrives first and the far edge catches up; moving the other way swaps them.
 */
export function thumbSprings(movingRight: boolean): { left: SpringConfig; right: SpringConfig } {
  'worklet';
  const lead = spring('stretch-lead');
  const trail = spring('stretch-trail');
  return movingRight ? { left: trail, right: lead } : { left: lead, right: trail };
}

const switchFlingSpeed = 200;

/**
 * Where a dragged switch lands when let go: a fling decides on its own, otherwise the knob goes to
 * whichever end it is nearer.
 */
export function switchCommit(position: number, velocity: number, travel: number): boolean {
  'worklet';
  if (velocity > switchFlingSpeed) return true;
  if (velocity < -switchFlingSpeed) return false;
  return position > travel / 2;
}

/** Past this share of its height, a released sheet closes. */
export const sheetCloseShare = 0.5;

/**
 * Whether a released sheet should close. The position is projected a fifth of a second ahead on
 * the release velocity, so a short fast flick closes it and a long slow drag back up does not.
 */
export function sheetShouldClose(offset: number, velocity: number, height: number): boolean {
  'worklet';
  return projectRelease(offset, velocity) / height > sheetCloseShare;
}

const swipeDismissDistance = 90;
const swipeDismissSpeed = 700;

/** A toast leaves when it is swiped 90 dp or flicked at 700 dp per second. */
export function shouldSwipeDismiss(translation: number, velocity: number): boolean {
  'worklet';
  return Math.abs(translation) >= swipeDismissDistance || Math.abs(velocity) >= swipeDismissSpeed;
}

/** The segment under a finger, clamped so a drag past either end keeps the first or last one. */
export function indexAtX(x: number, width: number, count: number): number {
  'worklet';
  if (count <= 1 || width <= 0) return 0;
  const raw = Math.floor((x / width) * count);
  return Math.min(count - 1, Math.max(0, raw));
}
