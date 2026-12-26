import {
  pullArmedAt,
  pullHoldAt,
  pullIndicatorOpacity,
  pullIndicatorScale,
  pullOffset,
  pullShouldRefresh,
  pullTrack,
} from './pull';
import { rubber } from './physics';

describe('pullOffset', () => {
  it('follows the finger through the kit rubber band and never passes the limit', () => {
    expect(pullOffset(0)).toBe(0);
    expect(pullOffset(100)).toBeCloseTo(rubber(100, pullTrack.limit, pullTrack.stiffness), 5);
    expect(pullOffset(10_000)).toBeLessThan(pullTrack.limit);
    expect(pullOffset(10_000)).toBeGreaterThan(pullTrack.limit - 2);
  });

  it('ignores a drag upwards', () => {
    expect(pullOffset(-40)).toBe(0);
  });

  it('keeps growing with the drag', () => {
    expect(pullOffset(200)).toBeGreaterThan(pullOffset(100));
  });
});

describe('arming', () => {
  it('arms past 60 and not at 60', () => {
    expect(pullArmedAt(60)).toBe(false);
    expect(pullArmedAt(60.5)).toBe(true);
  });

  it('refreshes on release only when armed', () => {
    expect(pullShouldRefresh(59)).toBe(false);
    expect(pullShouldRefresh(61)).toBe(true);
  });

  it('holds at 52 while refreshing and at 0 otherwise', () => {
    expect(pullHoldAt(true)).toBe(pullTrack.hold);
    expect(pullHoldAt(false)).toBe(0);
    expect(pullTrack.hold).toBe(52);
  });
});

describe('indicator', () => {
  it('fades in over the first 50 and stops at fully visible', () => {
    expect(pullIndicatorOpacity(0)).toBe(0);
    expect(pullIndicatorOpacity(25)).toBe(0.5);
    expect(pullIndicatorOpacity(80)).toBe(1);
  });

  it('grows from 0.6 to full size by 56', () => {
    expect(pullIndicatorScale(0)).toBeCloseTo(0.6, 5);
    expect(pullIndicatorScale(28)).toBeCloseTo(0.8, 5);
    expect(pullIndicatorScale(70)).toBeCloseTo(1, 5);
    expect(pullIndicatorScale(500)).toBeCloseTo(1, 5);
  });
});
