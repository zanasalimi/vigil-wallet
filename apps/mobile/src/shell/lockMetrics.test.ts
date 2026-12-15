import { guardianDimensions } from '../components/guardian';
import { lockFaceSize, lockFaceTop, splashRise } from './lockMetrics';

describe('lock metrics', () => {
  it('puts the face below the status area by a fixed offset', () => {
    expect(lockFaceTop(0)).toBe(lockFaceTop(54) - 54);
  });

  it('rises from the window centre to the face slot centre', () => {
    const rise = splashRise(800, 50);
    expect(rise).toBeLessThan(0);
    expect(rise).toBe(lockFaceTop(50) + guardianDimensions('lg').height / 2 - 400);
  });

  it('uses the smaller face on a compact window', () => {
    expect(lockFaceSize(640)).toBe('md');
    expect(lockFaceSize(641)).toBe('lg');
  });
});
