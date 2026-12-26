import {
  columnSpeed,
  directionOf,
  motionBlur,
  motionFade,
  pairFromRight,
  rollDelta,
  throttleLabel,
} from './odometerMath';

describe('rollDelta', () => {
  it('rolls the short way in the direction of the change', () => {
    expect(rollDelta(3, 7, 1)).toBe(4);
    expect(rollDelta(7, 3, -1)).toBe(-4);
  });

  it('wraps through nine and zero rather than spinning back', () => {
    expect(rollDelta(8, 1, 1)).toBe(3);
    expect(rollDelta(1, 8, -1)).toBe(-3);
  });

  it('does not move a digit that did not change', () => {
    expect(rollDelta(5, 5, 1)).toBe(0);
    expect(rollDelta(5, 5, -1)).toBe(0);
  });

  it('works from a position that has already wrapped past ten', () => {
    expect(rollDelta(12, 4, 1)).toBe(2);
  });
});

describe('directionOf', () => {
  it('is up when the number grew and down when it fell', () => {
    expect(directionOf('$1,204.10', '$1,204.20')).toBe(1);
    expect(directionOf('$1,204.20', '$1,204.10')).toBe(-1);
  });

  it('reads the digits, not the separators or the sign', () => {
    expect(directionOf('$999.99', '$1,000.00')).toBe(1);
  });

  it('treats an unchanged number as up so nothing flashes down', () => {
    expect(directionOf('$5.00', '$5.00')).toBe(1);
  });

  it('tells apart balances that differ beyond what a float can hold', () => {
    expect(directionOf('$9,007,199,254,740,993.00', '$9,007,199,254,740,992.00')).toBe(-1);
    expect(directionOf('$9,007,199,254,740,992.00', '$9,007,199,254,740,993.00')).toBe(1);
    expect(directionOf('1.0000000000000001', '1.0000000000000000')).toBe(-1);
  });

  it('compares numbers of different lengths and ignores leading zeros', () => {
    expect(directionOf('$0,099.50', '$100')).toBe(1);
    expect(directionOf('$100', '$99.99')).toBe(-1);
    expect(directionOf('$1.5', '$1.50')).toBe(1);
  });

  it('reads text with no digits as zero', () => {
    expect(directionOf('--', '$1.00')).toBe(1);
    expect(directionOf('$1.00', '--')).toBe(-1);
  });
});

describe('pairFromRight', () => {
  it('keeps the decimal point in place when a digit is added on the left', () => {
    const cells = pairFromRight('$999.99', '$1,000.00');
    expect(cells.map((cell) => cell.char).join('')).toBe('$1,000.00');
    // The cents pair with the old cents, so they roll instead of re-appearing.
    expect(cells[cells.length - 1]?.previous).toBe('9');
    expect(cells[cells.length - 2]?.previous).toBe('9');
    expect(cells[cells.length - 3]?.previous).toBe('.');
  });

  it('marks cells that have nothing before them as new', () => {
    const cells = pairFromRight('$99.00', '$100.00');
    expect(cells[0]?.previous).toBeNull();
  });

  it('reports every cell as unchanged for equal text', () => {
    const cells = pairFromRight('$1.00', '$1.00');
    expect(cells.every((cell) => cell.previous === cell.char)).toBe(true);
  });
});

describe('throttleLabel', () => {
  it('lets the first label through and holds later ones for five seconds', () => {
    expect(throttleLabel(null, '$1.00', 1000)).toEqual({ label: '$1.00', at: 1000 });
    expect(throttleLabel({ label: '$1.00', at: 1000 }, '$2.00', 3000)).toEqual({
      label: '$1.00',
      at: 1000,
    });
    expect(throttleLabel({ label: '$1.00', at: 1000 }, '$2.00', 6000)).toEqual({
      label: '$2.00',
      at: 6000,
    });
  });
});

describe('motion blur and fade', () => {
  it('blurs a moving column by speed up to 2.4 points', () => {
    expect(motionBlur(0)).toBe(0);
    expect(motionBlur(10)).toBeCloseTo(0.9);
    expect(motionBlur(100)).toBe(2.4);
  });

  it('fades a moving column by speed up to 45 percent', () => {
    expect(motionFade(0)).toBe(0);
    expect(motionFade(10)).toBeCloseTo(0.16);
    expect(motionFade(100)).toBe(0.45);
  });

  it('measures speed in digits per second from the step between two frames', () => {
    expect(columnSpeed(1.5, 1.25)).toBeCloseTo(15);
    expect(columnSpeed(1.25, 1.5)).toBeCloseTo(15);
  });
});
