import { clock } from './clock';

describe('clock', () => {
  it('pads minutes and seconds', () => {
    expect(clock(600)).toBe('10:00');
    expect(clock(65)).toBe('01:05');
  });

  it('never goes below zero', () => {
    expect(clock(-3)).toBe('00:00');
  });
});
