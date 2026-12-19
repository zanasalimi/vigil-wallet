import { permit2 } from './confirm';
import {
  currentSpenderNames,
  registrySpenderNames,
  setSpenderNames,
  spenderName,
  type SpenderNames,
} from './spenderName';

const unknown = '0x52908400098527886E0F7030069857D2E4169EE7';

afterEach(() => {
  setSpenderNames(registrySpenderNames);
});

describe('spenderName', () => {
  it('names Permit2, which is compiled into the app', () => {
    expect(spenderName(permit2, 1)).toBe('Permit2');
  });

  it('compares addresses without regard to case', () => {
    expect(spenderName(permit2.toLowerCase() as typeof permit2, 8453)).toBe('Permit2');
  });

  it('gives no name to any other address, so nothing from the app itself is believed', () => {
    expect(spenderName(unknown, 1)).toBeNull();
  });

  it('names Permit2 even where the chain is not known', () => {
    expect(spenderName(permit2)).toBe('Permit2');
  });

  it('asks the source that is installed, and goes back to the registry when it is reset', () => {
    const fake: SpenderNames = { nameOf: (spender) => (spender === unknown ? 'Pendle' : null) };
    setSpenderNames(fake);
    expect(currentSpenderNames()).toBe(fake);
    expect(spenderName(unknown, 1)).toBe('Pendle');
    setSpenderNames(registrySpenderNames);
    expect(spenderName(unknown, 1)).toBeNull();
  });
});
