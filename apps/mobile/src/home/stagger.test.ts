import { rowDelayMs, staggerMs, staggerCap } from './stagger';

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
