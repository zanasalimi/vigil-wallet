import {
  heavyDrag,
  pressDepth,
  projectRelease,
  rubber,
  swipeOffset,
  thumbSprings,
} from './physics';

describe('pressDepth', () => {
  it('presses small targets deeper than large ones and clamps at both ends', () => {
    expect(pressDepth(24)).toBe(0.94);
    expect(pressDepth(36)).toBeCloseTo(1 - 2 / 36, 5);
    expect(pressDepth(56)).toBeCloseTo(1 - 2 / 56, 5);
    expect(pressDepth(400)).toBe(0.985);
  });

  it('falls back to a 40 dp target before the first layout', () => {
    expect(pressDepth(0)).toBeCloseTo(1 - 2 / 40, 5);
  });

  it('never gets shallower as a target grows', () => {
    let last = 0;
    for (let height = 20; height <= 200; height += 4) {
      const depth = pressDepth(height);
      expect(depth).toBeGreaterThanOrEqual(last);
      last = depth;
    }
  });
});

describe('rubber', () => {
  it('is zero at rest, keeps the sign and never reaches the limit', () => {
    expect(rubber(0, 40)).toBe(0);
    expect(rubber(30, 40)).toBeGreaterThan(0);
    expect(rubber(-30, 40)).toBeLessThan(0);
    expect(Math.abs(rubber(100000, 40))).toBeLessThan(40);
  });

  it('is monotonic so a longer pull always moves further', () => {
    expect(rubber(20, 40)).toBeLessThan(rubber(60, 40));
  });
});

describe('projectRelease', () => {
  it('adds a fifth of a second of the release velocity to the position', () => {
    expect(projectRelease(0.2, 1)).toBeCloseTo(0.4, 5);
    expect(projectRelease(0.6, -2)).toBeCloseTo(0.2, 5);
  });
});

describe('heavyDrag', () => {
  it('follows the finger 1:1 for the first 65% of the track', () => {
    expect(heavyDrag(100, 300)).toBe(100);
    expect(heavyDrag(195, 300)).toBe(195);
  });

  it('moves the knob less than the finger after that and stays inside the track', () => {
    const knob = heavyDrag(250, 300);
    expect(knob).toBeGreaterThan(195);
    expect(knob).toBeLessThan(250);
    expect(heavyDrag(100000, 300)).toBeLessThan(300);
  });

  it('never goes negative', () => {
    expect(heavyDrag(-40, 300)).toBe(0);
  });
});

describe('swipeOffset', () => {
  it('resists more the further a row is pulled and never passes the limit', () => {
    expect(swipeOffset(-10)).toBeLessThan(0);
    expect(swipeOffset(-10)).toBeGreaterThan(-10.5);
    expect(swipeOffset(-150)).toBeGreaterThan(-150);
    expect(swipeOffset(-10000)).toBeGreaterThanOrEqual(-240);
  });

  it('lets a short pull the other way rubber-band', () => {
    expect(swipeOffset(30)).toBeGreaterThan(0);
    expect(swipeOffset(30)).toBeLessThan(12);
  });
});

describe('thumbSprings', () => {
  it('moving right, the right edge leads on the stiff spring and the left edge trails', () => {
    const right = thumbSprings(true);
    expect(right.right.stiffness).toBe(620);
    expect(right.left.stiffness).toBe(260);
  });

  it('swaps them when moving left, so the stretch follows the direction', () => {
    const left = thumbSprings(false);
    expect(left.left.stiffness).toBe(620);
    expect(left.right.stiffness).toBe(260);
  });
});
