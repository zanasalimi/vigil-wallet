import { phaseAt, slowOpTimeouts } from './slowOp';

describe('phaseAt', () => {
  it.each([
    [0, 'quick'],
    [299, 'quick'],
    [300, 'working'],
    [1999, 'working'],
    [2000, 'explain'],
    [9999, 'explain'],
    [10000, 'stuck'],
    [14999, 'stuck'],
    [15000, 'timeout'],
    [60000, 'timeout'],
  ] as const)('is %d ms in, so the phase is %s', (elapsed, phase) => {
    expect(phaseAt(elapsed, slowOpTimeouts.standard)).toBe(phase);
  });

  it('waits longer for chain reads and WalletConnect requests', () => {
    expect(slowOpTimeouts.chainRead).toBe(30000);
    expect(slowOpTimeouts.walletConnect).toBe(30000);
    expect(phaseAt(20000, slowOpTimeouts.chainRead)).toBe('stuck');
    expect(phaseAt(30000, slowOpTimeouts.chainRead)).toBe('timeout');
  });

  it('never reports a phase before the one that is next due', () => {
    const order = ['quick', 'working', 'explain', 'stuck', 'timeout'];
    let last = 0;
    for (let ms = 0; ms <= 16000; ms += 100) {
      const index = order.indexOf(phaseAt(ms, 15000));
      expect(index).toBeGreaterThanOrEqual(last);
      last = index;
    }
  });
});
