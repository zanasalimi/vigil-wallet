import { identiconOf } from './identiconShape';

const ana = '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F';

describe('identiconOf', () => {
  it('is the same for the same address and for its lower-case form', () => {
    expect(identiconOf(ana)).toEqual(identiconOf(ana.toLowerCase()));
  });

  it('differs between addresses', () => {
    expect(identiconOf(ana)).not.toEqual(identiconOf('0x3Bd2F0a91c77E4b2D10e8aC5b6F4D2e9a01d19aC'));
  });

  it('keeps every dot inside the circle and mirrors it left to right', () => {
    const { dots } = identiconOf(ana);
    for (const dot of dots) {
      expect(Math.hypot(dot.x - 22, dot.y - 22)).toBeLessThanOrEqual(22);
      expect(dots.some((other) => other.y === dot.y && other.x === 44 - dot.x)).toBe(true);
    }
  });

  it('picks a hue between 0 and 359 with the second stop 40 degrees on', () => {
    const { hue, hueEnd } = identiconOf(ana);
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThan(360);
    expect(hueEnd).toBe((hue + 40) % 360);
  });
});
