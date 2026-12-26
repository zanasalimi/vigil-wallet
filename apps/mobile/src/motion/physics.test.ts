import {
  indexAtX,
  heavyDrag,
  pressDepth,
  projectRelease,
  rubber,
  sheetShouldClose,
  shouldSwipeDismiss,
  swipeOffset,
  switchCommit,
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

describe('switchCommit', () => {
  it('follows a fling whichever side the knob is on', () => {
    expect(switchCommit(2, 400, 20)).toBe(true);
    expect(switchCommit(18, -400, 20)).toBe(false);
  });

  it('otherwise goes to the nearer end', () => {
    expect(switchCommit(11, 0, 20)).toBe(true);
    expect(switchCommit(9, 100, 20)).toBe(false);
    expect(switchCommit(10, 0, 20)).toBe(false);
  });
});

describe('sheetShouldClose', () => {
  it('closes on a drag past half the height', () => {
    expect(sheetShouldClose(420, 0, 800)).toBe(true);
    expect(sheetShouldClose(380, 0, 800)).toBe(false);
  });

  it('closes on a short fast flick down', () => {
    expect(sheetShouldClose(100, 2000, 800)).toBe(true);
  });

  it('stays open after a long drag that ends moving back up', () => {
    expect(sheetShouldClose(500, -1500, 800)).toBe(false);
  });
});

describe('shouldSwipeDismiss', () => {
  it('leaves at 90 dp in either direction', () => {
    expect(shouldSwipeDismiss(90, 0)).toBe(true);
    expect(shouldSwipeDismiss(-90, 0)).toBe(true);
    expect(shouldSwipeDismiss(89, 0)).toBe(false);
  });

  it('leaves on a flick of 700 dp per second', () => {
    expect(shouldSwipeDismiss(10, 700)).toBe(true);
    expect(shouldSwipeDismiss(-10, -700)).toBe(true);
    expect(shouldSwipeDismiss(10, 699)).toBe(false);
  });
});

describe('indexAtX', () => {
  it('maps a position to its segment and clamps beyond both ends', () => {
    expect(indexAtX(0, 300, 3)).toBe(0);
    expect(indexAtX(150, 300, 3)).toBe(1);
    expect(indexAtX(299, 300, 3)).toBe(2);
    expect(indexAtX(-40, 300, 3)).toBe(0);
    expect(indexAtX(900, 300, 3)).toBe(2);
  });

  it('returns the first segment when there is nothing to measure', () => {
    expect(indexAtX(10, 0, 3)).toBe(0);
    expect(indexAtX(10, 300, 1)).toBe(0);
  });
});
