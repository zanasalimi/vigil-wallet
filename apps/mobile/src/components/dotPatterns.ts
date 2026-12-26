// The kit draws its spinner, hold ring and result glyphs on one small grid of dots. These are the
// same patterns as pure worklets, so a component can evaluate them per dot on the UI thread.

export type DotPattern = 'ring' | 'check' | 'cross' | 'bang' | 'spin' | 'scan' | 'off';

export interface Dot {
  /** Position on the unit disc, -1 to 1. */
  x: number;
  y: number;
  /** Distance from the centre, used to stagger a morph outward from the middle. */
  r: number;
}

const TAU = Math.PI * 2;

/** Dots of an n by n grid that fall inside the circle, as the kit lays them out. */
export function dotLayout(n: number): Dot[] {
  const dots: Dot[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const x = (i / (n - 1)) * 2 - 1;
      const y = (j / (n - 1)) * 2 - 1;
      if (x * x + y * y > 1.12) continue;
      dots.push({ x, y, r: Math.hypot(x, y) });
    }
  }
  return dots;
}

function segmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  'worklet';
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/**
 * How lit a dot is, 0 to 1. `time` is in seconds and drives the spinner; `progress` is 0 to 1 and
 * drives the ring, which fills clockwise from twelve o'clock.
 */
export function dotValue(
  pattern: DotPattern,
  x: number,
  y: number,
  time: number,
  progress: number,
): number {
  'worklet';
  const r = Math.hypot(x, y);
  switch (pattern) {
    case 'ring': {
      if (r < 0.58) return 0;
      const angle = (Math.atan2(x, -y) / (Math.PI * 2) + 1) % 1;
      return angle <= progress ? 1 : 0;
    }
    case 'check':
      return Math.min(
        segmentDistance(x, y, -0.62, 0.02, -0.16, 0.46),
        segmentDistance(x, y, -0.16, 0.46, 0.62, -0.48),
      ) < 0.21
        ? 1
        : 0;
    case 'cross':
      return segmentDistance(x, y, -0.55, -0.55, 0.55, 0.55) < 0.21 ||
        segmentDistance(x, y, -0.55, 0.55, 0.55, -0.55) < 0.21
        ? 1
        : 0;
    case 'bang':
      return segmentDistance(x, y, 0, -0.7, 0, 0.2) < 0.2 || Math.hypot(x, y - 0.62) < 0.2 ? 1 : 0;
    case 'spin': {
      if (r < 0.45 || r > 1.05) return 0;
      let behind = (time * 7 - Math.atan2(y, x)) % (Math.PI * 2);
      if (behind < 0) behind += Math.PI * 2;
      return behind < 2.4 ? 1 - behind / 2.4 : 0;
    }
    case 'scan': {
      // A soft band that sweeps down and back across the disc while checks run.
      const d = y - Math.sin(time * 3.2) * 1.15;
      return Math.exp(-d * d * 12);
    }
    case 'off':
      return 0;
  }
}

/** Full turn of the spinner, in milliseconds, at the kit's seven radians per second. */
export const spinPeriodMs = Math.round((TAU / 7) * 1000);

/** One down-and-back sweep of the scan band, in milliseconds. */
export const scanPeriodMs = Math.round((TAU / 3.2) * 1000);
