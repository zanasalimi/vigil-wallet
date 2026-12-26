import { rubber } from './physics';

/** The kit's pull-to-refresh numbers, in dp. */
export const pullTrack = {
  /** The most the content can be pulled down, however far the finger goes. */
  limit: 110,
  stiffness: 0.8,
  /** Past this the release starts a refresh, and a tick tells the finger so. */
  arm: 60,
  /** Where the content rests while a refresh runs, enough to show the eyes above it. */
  hold: 52,
  /** The eyes stay at least this long so a fast answer does not flash them. */
  minHoldMs: 1100,
} as const;

/** How far the content moves for a finger drag. */
export function pullOffset(drag: number): number {
  'worklet';
  return rubber(Math.max(0, drag), pullTrack.limit, pullTrack.stiffness);
}

export function pullArmedAt(offset: number): boolean {
  'worklet';
  return offset > pullTrack.arm;
}

export function pullShouldRefresh(offset: number): boolean {
  'worklet';
  return pullArmedAt(offset);
}

export function pullHoldAt(refreshing: boolean): number {
  'worklet';
  return refreshing ? pullTrack.hold : 0;
}

const clamp = (value: number, low: number, high: number) => {
  'worklet';
  return Math.min(high, Math.max(low, value));
};

export function pullIndicatorOpacity(offset: number): number {
  'worklet';
  return clamp(offset / 50, 0, 1);
}

export function pullIndicatorScale(offset: number): number {
  'worklet';
  return 0.6 + clamp(offset / 140, 0, 0.4);
}
