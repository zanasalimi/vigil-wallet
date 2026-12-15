import { roundedRectPath } from './roundedRect';

describe('roundedRectPath', () => {
  it('starts after the top left corner and closes', () => {
    const d = roundedRectPath(0, 0, 10, 10, 2);
    expect(d.startsWith('M2 0H8')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
  });

  it('never rounds more than half the shorter side', () => {
    expect(roundedRectPath(0, 0, 4, 10, 9)).toBe(roundedRectPath(0, 0, 4, 10, 2));
  });
});
