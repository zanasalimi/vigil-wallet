import { behindValues, sheetBehind } from './sheetBehind';

describe('behindValues', () => {
  it('leaves the screen alone while no sheet is open', () => {
    expect(behindValues(0)).toEqual({ scale: 1, translateY: 0, brightness: 1, radius: 0 });
  });

  it('shrinks, lowers, dims and rounds the screen as far as the kit does when a sheet is fully open', () => {
    const open = behindValues(1);
    expect(open.scale).toBeCloseTo(0.93);
    expect(open.translateY).toBe(14);
    expect(open.brightness).toBeCloseTo(0.6);
    expect(open.radius).toBeCloseTo(58 * 0.72);
  });

  it('follows the sheet halfway at half open', () => {
    const half = behindValues(0.5);
    expect(half.scale).toBeCloseTo(0.965);
    expect(half.translateY).toBe(7);
  });

  it('holds still outside the sheet’s travel, as when it is pulled past its rest point', () => {
    expect(behindValues(1.4)).toEqual(behindValues(1));
    expect(behindValues(-0.2)).toEqual(behindValues(0));
  });
});

describe('sheetBehind', () => {
  it('starts closed', () => {
    expect(sheetBehind.value).toBe(0);
  });
});
