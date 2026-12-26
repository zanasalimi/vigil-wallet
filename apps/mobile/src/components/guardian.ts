import { theme } from '../theme';

export const guardianMoods = ['idle', 'happy', 'scan', 'warn', 'alarm', 'sleep', 'ok'] as const;
export type GuardianMood = (typeof guardianMoods)[number];

export const guardianSizes = ['badge', 'sm', 'md', 'compact', 'sheet', 'lg', 'xl', 'hero'] as const;
export type GuardianSize = (typeof guardianSizes)[number];

const widths: Readonly<Record<GuardianSize, number>> = {
  badge: theme.size['guardian-badge'],
  sm: theme.size['guardian-sm'],
  md: theme.size['guardian-md'],
  compact: theme.size['guardian-compact'],
  sheet: theme.size['guardian-sheet'],
  lg: theme.size['guardian-lg'],
  xl: theme.size['guardian-xl'],
  hero: theme.size['guardian-hero'],
};

// Every mark shares one aspect ratio so the eyes keep their proportions at any size.
const aspect = 0.55;

export function guardianDimensions(size: GuardianSize): { width: number; height: number } {
  const width = widths[size];
  return { width, height: Math.ceil(width * aspect) };
}

/** The numbers that describe one expression. Units are 1u = a seventh of the canvas height. */
export interface EyeShape {
  /** Half the eye's width. */
  rx: number;
  /** Half the eye's height. */
  ry: number;
  /** 0 to 1: how far a rising arch eats the bottom of the eye (a closed, smiling eye). */
  smile: number;
  /** 0 to 1: how far the top is sliced so the inner corners sit higher (worry). */
  tilt: number;
  /** Distance between the eye centres. */
  gap: number;
}

export const moodShapes: Readonly<Record<GuardianMood, EyeShape>> = {
  idle: { rx: 1.12, ry: 2.0, smile: 0, tilt: 0, gap: 4.3 },
  happy: { rx: 1.3, ry: 1.75, smile: 1, tilt: 0, gap: 4.5 },
  scan: { rx: 1.0, ry: 1.6, smile: 0, tilt: 0, gap: 4.1 },
  warn: { rx: 1.15, ry: 1.8, smile: 0, tilt: 0.55, gap: 4.4 },
  alarm: { rx: 1.5, ry: 2.3, smile: 0, tilt: 0, gap: 4.9 },
  sleep: { rx: 1.3, ry: 0.2, smile: 0, tilt: 0, gap: 4.5 },
  ok: { rx: 1.3, ry: 1.75, smile: 1, tilt: 0, gap: 4.5 },
};

export const moodColors: Readonly<Record<GuardianMood, string>> = {
  idle: theme.color.text.primary,
  happy: theme.color.text.primary,
  scan: theme.color.text.primary,
  warn: theme.color.status.warning,
  alarm: theme.color.status.danger,
  sleep: theme.color.status.asleep,
  ok: theme.color.status.safe,
};

/** Moods that keep moving on their own and so need a frame clock. */
export function isAlive(mood: GuardianMood): boolean {
  return mood === 'idle' || mood === 'sleep' || mood === 'scan' || mood === 'alarm';
}

/** Longest the eyes travel from centre, in units, when looking to a canvas edge. */
export const lookReach = { x: 1.1, y: 0.6 };

/** How far the eyes rise for a moment when the mood turns happy. */
export const happyLift = -0.35;

/** How long the eyes stay lifted before settling back. */
export const happyHopMs = 380;

export interface EyeFrame {
  /** Current animated values, in units. */
  rx: number;
  ry: number;
  smile: number;
  tilt: number;
  gap: number;
  lx: number;
  ly: number;
  /** 0 open, 1 shut. */
  blink: number;
  shake: number;
  /** Seconds on the frame clock; drives the scan sweep, the alarm shake and the slow breathing. */
  time: number;
  mood: GuardianMood;
}

export interface EyeGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  /** The ellipse that carves the bottom away, or null when the eye is not smiling. */
  arch: { cx: number; cy: number; rx: number; ry: number } | null;
  /** The polygon that slices the top for worry, as SVG path data, or null. */
  slice: string | null;
}

const clamp = (value: number, low: number, high: number): number => {
  'worklet';
  return Math.min(high, Math.max(low, value));
};

/** Pixels per unit for a canvas: the eyes fit whichever of height or width is tighter. */
export function unitOf(width: number, height: number): number {
  'worklet';
  return Math.min(height / 7, width / 13);
}

/**
 * Geometry of one eye. A blink squashes the eye and widens it a touch so its volume holds;
 * the breathing only applies while the guardian is idle or resting.
 */
export function eyeGeometry(
  side: -1 | 1,
  frame: EyeFrame,
  width: number,
  height: number,
): EyeGeometry {
  'worklet';
  const u = unitOf(width, height);
  const blink = clamp(frame.blink, 0, 1);
  const breathes = frame.mood === 'idle' || frame.mood === 'sleep';
  const breathe = breathes ? 1 + 0.03 * Math.sin(frame.time * 1.7) : 1;
  const sweep = frame.mood === 'scan' ? Math.sin(frame.time * 2.4) * 1.2 : frame.lx;
  const shake = frame.shake * Math.sin(frame.time * 55) * 0.5;

  const rx = frame.rx * (1 + 0.14 * blink) * u;
  const ry = Math.max(0.16, frame.ry * (1 - 0.9 * blink) * breathe) * u;
  const cx = width / 2 + ((side * frame.gap) / 2 + sweep + shake) * u;
  const cy = height / 2 + frame.ly * u;

  const smile = clamp(frame.smile, 0, 1.2);
  let arch: EyeGeometry['arch'] = null;
  if (smile > 0.01) {
    const archRy = ry * 0.85;
    const rise = ry + archRy + 2;
    arch = {
      cx,
      cy: cy + rise + (ry * 0.7 - rise) * smile,
      rx: rx * 1.25,
      ry: archRy,
    };
  }

  const tilt = Math.max(0, frame.tilt);
  let slice: string | null = null;
  if (tilt > 0.01) {
    const edge = -ry + tilt * ry * 0.55;
    const lean = tilt * rx * 0.95;
    const left = cx - rx - 3;
    const right = cx + rx + 3;
    const top = cy - ry - 3;
    slice = `M${String(left)},${String(top)} L${String(right)},${String(top)} L${String(right)},${String(cy + edge + side * lean)} L${String(left)},${String(cy + edge - side * lean)} Z`;
  }

  return {
    x: cx - rx,
    y: cy - ry,
    width: rx * 2,
    height: ry * 2,
    radius: Math.min(rx, ry),
    arch,
    slice,
  };
}

export interface BlinkLoop {
  /** Called when the lids should shut; the loop reopens them itself after `closedMs`. */
  blink: () => void;
  open: () => void;
  random: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

/** Real blinks last about 150 ms: shut fast, reopen at once. */
export const closedMs = 90;
export const blinkEveryMs = { min: 2400, spread: 3400 };
export const doubleBlinkChance = 0.22;
export const doubleBlinkAfterMs = 240;

/** Schedules irregular blinks, sometimes two in a row. Returns a function that stops them. */
export function startBlinkLoop(loop: BlinkLoop): () => void {
  const handles = new Set<unknown>();
  let stopped = false;

  const later = (run: () => void, ms: number): void => {
    const handle = loop.setTimer(() => {
      handles.delete(handle);
      if (!stopped) run();
    }, ms);
    handles.add(handle);
  };

  const shut = (): void => {
    loop.blink();
    later(loop.open, closedMs);
  };

  const next = (): void => {
    later(
      () => {
        shut();
        if (loop.random() < doubleBlinkChance) later(shut, doubleBlinkAfterMs);
        next();
      },
      blinkEveryMs.min + loop.random() * blinkEveryMs.spread,
    );
  };

  next();
  return () => {
    stopped = true;
    handles.forEach((handle) => {
      loop.clearTimer(handle);
    });
    handles.clear();
  };
}
