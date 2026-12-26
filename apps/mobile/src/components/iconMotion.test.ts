import { gestureAt, iconGestures } from './iconMotion';

describe('icon gestures', () => {
  it.each(Object.entries(iconGestures))('%s lists one value for every stop', (_name, gesture) => {
    for (const values of [gesture.translateY, gesture.rotate, gesture.scale, gesture.opacity]) {
      if (values !== undefined) expect(values).toHaveLength(gesture.stops.length);
    }
    expect([...gesture.stops].sort((a, b) => a - b)).toEqual([...gesture.stops]);
    expect(gesture.stops[0]).toBe(0);
    expect(gesture.stops[gesture.stops.length - 1]).toBe(1);
  });

  it('send lifts out, reappears from below and lands back', () => {
    const send = iconGestures.send;
    if (send === undefined) throw new Error('send is missing');
    expect(gestureAt(send, 0)).toMatchObject({ translateY: 0, opacity: 1 });
    expect(gestureAt(send, 0.38)).toMatchObject({ translateY: -7, opacity: 0 });
    expect(gestureAt(send, 0.39)).toMatchObject({ translateY: 7, opacity: 0 });
    expect(gestureAt(send, 1)).toMatchObject({ translateY: 0, opacity: 1 });
  });

  it('approvals dips to 80 percent and comes back', () => {
    const approvals = iconGestures.approvals;
    if (approvals === undefined) throw new Error('approvals is missing');
    expect(gestureAt(approvals, 0.3).scale).toBeCloseTo(0.8);
    expect(gestureAt(approvals, 1).scale).toBe(1);
  });

  it('the bell swings 14, -12, 8, -4 degrees and rests', () => {
    const bell = iconGestures.bell;
    if (bell === undefined) throw new Error('bell is missing');
    expect([0.2, 0.4, 0.6, 0.8, 1].map((at) => gestureAt(bell, at).rotate)).toEqual([
      14, -12, 8, -4, 0,
    ]);
  });
});
