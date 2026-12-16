/** Shortest roll of a digit column from `current` (which may exceed 9 after earlier rolls) to `target`. */
export function rollDelta(current: number, target: number, direction: 1 | -1): number {
  const at = ((current % 10) + 10) % 10;
  if (at === target) return 0;
  return direction >= 0 ? (((target - at) % 10) + 10) % 10 : -((((at - target) % 10) + 10) % 10);
}

function digitsOf(text: string): number {
  return Number.parseFloat(text.replace(/[^\d.]/g, '')) || 0;
}

/** Up when the number grew; an unchanged number counts as up so nothing flashes red. */
export function directionOf(previous: string, next: string): 1 | -1 {
  return digitsOf(next) >= digitsOf(previous) ? 1 : -1;
}

export interface PairedCell {
  char: string;
  /** The character this cell had before, or null when the cell is new. */
  previous: string | null;
}

/**
 * Pairs the new text with the old from the right, so the decimal point stays where it is and a
 * longer number grows to the left.
 */
export function pairFromRight(previous: string, next: string): PairedCell[] {
  return next.split('').map((char, index, all) => {
    const fromRight = all.length - index;
    const before = previous[previous.length - fromRight];
    return { char, previous: before ?? null };
  });
}

export const labelIntervalMs = 5000;

export interface SpokenLabel {
  label: string;
  at: number;
}

/**
 * The accessible label follows the value at most once every five seconds, so a ticking price does
 * not make a screen reader talk over itself.
 */
export function throttleLabel(current: SpokenLabel | null, next: string, now: number): SpokenLabel {
  if (current === null || now - current.at >= labelIntervalMs) return { label: next, at: now };
  return current;
}

const frameRate = 60;

/** How fast a column is moving, in digits per second, from its step since the last frame. */
export function columnSpeed(position: number, previous: number): number {
  'worklet';
  return Math.abs(position - previous) * frameRate;
}

/** A moving column softens with its speed, so a fast roll reads as a smear and a slow one stays crisp. */
export function motionBlur(speed: number): number {
  'worklet';
  return Math.min(2.4, speed * 0.09);
}

export function motionFade(speed: number): number {
  'worklet';
  return Math.min(0.45, speed * 0.016);
}

/** The colour of a change fades out over this long, as the kit's does. */
export const flashMs = 900;
