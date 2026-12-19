import { permit2 } from '../approvals/confirm';
import { spenders } from './kitScenario';
import { kitSpenderNames } from './kitSpenderNames';

describe('kit scenario spender names', () => {
  it('names the three apps the kit shows', () => {
    expect(kitSpenderNames.nameOf(spenders.fastBridge, 8453)).toBe('FastBridge');
    expect(kitSpenderNames.nameOf(spenders.pendle, 1)).toBe('Pendle');
    expect(kitSpenderNames.nameOf(spenders.uniswap, 8453)).toBe('Uniswap');
  });

  it('names the rest of the kit list, and leaves the fourth row as its address', () => {
    expect(kitSpenderNames.nameOf(spenders.oneInch, 1)).toBe('1inch Router');
    expect(kitSpenderNames.nameOf(spenders.gmx, 42161)).toBe('GMX');
    expect(kitSpenderNames.nameOf(spenders.stranger, 1)).toBeNull();
  });

  it('matches an address in any case and leaves every other address unnamed', () => {
    const lower = spenders.fastBridge.toLowerCase() as typeof spenders.fastBridge;
    expect(kitSpenderNames.nameOf(lower, 8453)).toBe('FastBridge');
    expect(kitSpenderNames.nameOf('0x52908400098527886E0F7030069857D2E4169EE7', 1)).toBeNull();
  });

  it('still names Permit2, as the real source does', () => {
    expect(kitSpenderNames.nameOf(permit2, 1)).toBe('Permit2');
  });
});
