/** Shortest roll of a digit column from `current` (which may exceed 9 after earlier rolls) to `target`. */
export function rollDelta(current: number, target: number, direction: 1 | -1): number {
  const at = ((current % 10) + 10) % 10;
  if (at === target) return 0;
  return direction >= 0 ? (((target - at) % 10) + 10) % 10 : -((((at - target) % 10) + 10) % 10);
}

/** The whole and fractional digits of a display string, with separators, symbols and signs dropped. */
function splitDigits(text: string): { whole: string; fraction: string } {
  const [whole = '', ...rest] = text.replace(/[^\d.]/g, '').split('.');
  return { whole: whole.replace(/^0+/, ''), fraction: rest.join('') };
}

// Compared as digit strings, because a balance past 2^53 or with many decimals is not exact as a float.
function compareDisplayed(left: string, right: string): number {
  const a = splitDigits(left);
  const b = splitDigits(right);
  if (a.whole.length !== b.whole.length) return a.whole.length - b.whole.length;
  if (a.whole !== b.whole) return a.whole < b.whole ? -1 : 1;
  const width = Math.max(a.fraction.length, b.fraction.length);
  const fa = a.fraction.padEnd(width, '0');
  const fb = b.fraction.padEnd(width, '0');
  return fa === fb ? 0 : fa < fb ? -1 : 1;
}

/** Up when the number grew; an unchanged number counts as up so nothing flashes red. */
export function directionOf(previous: string, next: string): 1 | -1 {
  return compareDisplayed(next, previous) >= 0 ? 1 : -1;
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
