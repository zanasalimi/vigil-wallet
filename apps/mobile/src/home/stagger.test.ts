import { setReduceMotion } from '../motion/reduceMotion';
import { rowDelayMs, rowLeaving, staggerMs, staggerCap } from './stagger';

describe('rowDelayMs', () => {
  it('starts at zero and steps by 45 ms', () => {
    expect(staggerMs).toBe(45);
    expect(rowDelayMs(0)).toBe(0);
    expect(rowDelayMs(3)).toBe(135);
  });

  it('stops growing so a long list does not trail in for seconds', () => {
    expect(rowDelayMs(500)).toBe(staggerCap * staggerMs);
  });
});

describe('rowLeaving', () => {
  afterEach(() => {
    setReduceMotion(false);
  });

  it('fades the old row out in place, with no movement', () => {
    const leaving = rowLeaving();
    expect(leaving.initialValues).toEqual({ opacity: 1 });
    expect(Object.keys(leaving.animations)).toEqual(['opacity']);
  });

  it('still only fades when motion is reduced', () => {
    setReduceMotion(true);
    expect(Object.keys(rowLeaving().animations)).toEqual(['opacity']);
  });
});
