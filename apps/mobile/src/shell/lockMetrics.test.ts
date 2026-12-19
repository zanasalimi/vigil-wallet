import { guardianDimensions } from '../components/guardian';
import {
  lockBottomOffset,
  lockEdge,
  lockFaceOffset,
  lockFaceSize,
  lockFaceTop,
  splashRise,
} from './lockMetrics';

describe('lock metrics', () => {
  it('keeps the face the same distance from the screen top whatever the inset', () => {
    expect(lockFaceTop(24)).toBe(lockEdge.regular.top);
    expect(lockFaceTop(59)).toBe(lockEdge.regular.top);
    expect(lockFaceOffset(24)).toBe(lockEdge.regular.top - 24);
  });

  it('never lets the face touch a status area taller than the kit allows for', () => {
    expect(lockFaceTop(120)).toBeGreaterThan(120);
  });

  it('keeps the last row the same distance from the screen bottom', () => {
    expect(lockBottomOffset(20) + 20).toBe(lockEdge.regular.bottom);
    expect(lockBottomOffset(200)).toBeGreaterThan(0);
  });

  it('uses the tighter edges on a compact window', () => {
    expect(lockFaceTop(24, 'compact')).toBe(lockEdge.compact.top);
    expect(lockBottomOffset(0, 'compact')).toBe(lockEdge.compact.bottom);
  });

  it('rises from the window centre to the face slot centre', () => {
    const rise = splashRise(800, 50);
    expect(rise).toBeLessThan(0);
    expect(rise).toBe(lockFaceTop(50, 'lg') + guardianDimensions('lg').height / 2 - 400);
  });

  it('uses the smaller face on a compact window', () => {
    expect(lockFaceSize(699)).toBe('compact');
    expect(lockFaceSize(700)).toBe('lg');
  });
});
