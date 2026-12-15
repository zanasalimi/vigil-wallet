import { permit2 } from './confirm';
import { spenderName } from './spenderName';

describe('spenderName', () => {
  it('names Permit2, which is compiled into the app', () => {
    expect(spenderName(permit2)).toBe('Permit2');
  });

  it('compares addresses without regard to case', () => {
    expect(spenderName(permit2.toLowerCase() as typeof permit2)).toBe('Permit2');
  });

  it('gives no name to any other address, so nothing from the app itself is believed', () => {
    expect(spenderName('0x52908400098527886E0F7030069857D2E4169EE7')).toBeNull();
  });
});
