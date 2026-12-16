import { dotLayout, dotValue, scanPeriodMs, type DotPattern } from './dotPatterns';

const lit = (pattern: DotPattern, progress = 0, time = 0) =>
  dotLayout(9).filter((dot) => dotValue(pattern, dot.x, dot.y, time, progress) > 0.5).length;

describe('dotLayout', () => {
  it('is a 9 by 9 grid clipped to a circle', () => {
    const dots = dotLayout(9);
    expect(dots.length).toBeGreaterThan(50);
    expect(dots.length).toBeLessThan(81);
    for (const dot of dots) expect(dot.x * dot.x + dot.y * dot.y).toBeLessThanOrEqual(1.12);
  });

  it('is symmetric about the centre', () => {
    const dots = dotLayout(9);
    for (const dot of dots) {
      expect(dots.some((other) => other.x === -dot.x && other.y === -dot.y)).toBe(true);
    }
  });

  it('records each dot distance from the centre for the morph delay', () => {
    const centre = dotLayout(9).find((dot) => dot.x === 0 && dot.y === 0);
    expect(centre?.r).toBe(0);
  });
});

describe('ring pattern', () => {
  it('lights only the dot at twelve o clock at zero and the whole outer ring at one', () => {
    expect(lit('ring', 0)).toBeLessThanOrEqual(2);
    const full = lit('ring', 1);
    expect(full).toBeGreaterThan(20);
  });

  it('never lights the inner dots', () => {
    for (const dot of dotLayout(9)) {
      if (dot.r < 0.58) expect(dotValue('ring', dot.x, dot.y, 0, 1)).toBe(0);
    }
  });

  it('fills clockwise from twelve o clock as progress grows', () => {
    const counts = [0.1, 0.25, 0.5, 0.75, 1].map((p) => lit('ring', p));
    for (let i = 1; i < counts.length; i += 1) {
      expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1] ?? 0);
    }
    // The dot straight above the centre is the first to light.
    const top = dotLayout(9).find((dot) => dot.x === 0 && dot.y < -0.7);
    expect(top).toBeDefined();
    expect(dotValue('ring', top?.x ?? 0, top?.y ?? 0, 0, 0.05)).toBe(1);
    const bottom = dotLayout(9).find((dot) => dot.x === 0 && dot.y > 0.7);
    expect(dotValue('ring', bottom?.x ?? 0, bottom?.y ?? 0, 0, 0.4)).toBe(0);
  });
});

describe('glyph patterns', () => {
  it('draws a check, a cross and an exclamation mark with different dots', () => {
    const counts = (['check', 'cross', 'bang'] as const).map((pattern) => lit(pattern));
    for (const count of counts) expect(count).toBeGreaterThan(5);
    expect(new Set(counts).size).toBeGreaterThan(1);
  });

  it('draws nothing for off', () => {
    expect(lit('off')).toBe(0);
  });
});

describe('spin pattern', () => {
  it('lights a trailing arc that moves with time', () => {
    const early = dotLayout(9).map((dot) => dotValue('spin', dot.x, dot.y, 0, 0));
    const later = dotLayout(9).map((dot) => dotValue('spin', dot.x, dot.y, 0.3, 0));
    expect(early).not.toEqual(later);
    expect(Math.max(...early)).toBeGreaterThan(0.5);
  });

  it('keeps the centre dark', () => {
    expect(dotValue('spin', 0, 0, 0.2, 0)).toBe(0);
  });
});

describe('scan pattern', () => {
  it('lights a band across the middle at the start of a sweep', () => {
    const band = dotLayout(9).filter((dot) => dotValue('scan', dot.x, dot.y, 0, 0) > 0.5);
    expect(band.length).toBeGreaterThan(0);
    for (const dot of band) expect(Math.abs(dot.y)).toBeLessThan(0.3);
  });

  it('moves the band towards the bottom as time passes and back again', () => {
    const centreOfLight = (time: number) => {
      const dots = dotLayout(9);
      const total = dots.reduce((sum, dot) => sum + dotValue('scan', dot.x, dot.y, time, 0), 0);
      return (
        dots.reduce((sum, dot) => sum + dot.y * dotValue('scan', dot.x, dot.y, time, 0), 0) / total
      );
    };
    expect(centreOfLight(0.3)).toBeGreaterThan(0.3);
    expect(centreOfLight(((Math.PI * 3) / 2 / 3.2) * 1)).toBeLessThan(-0.3);
  });

  it('repeats after one sweep', () => {
    expect(scanPeriodMs).toBe(Math.round(((Math.PI * 2) / 3.2) * 1000));
    const dot = { x: 0.25, y: 0.5 };
    expect(dotValue('scan', dot.x, dot.y, 0.4, 0)).toBeCloseTo(
      dotValue('scan', dot.x, dot.y, 0.4 + scanPeriodMs / 1000, 0),
      3,
    );
  });
});
