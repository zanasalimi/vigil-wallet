import { presentValues } from './presentValues';

describe('presentValues', () => {
  it('keeps the values that are set and leaves out the ones that are not', () => {
    expect(presentValues({ a: 'x', b: null, c: 'y' })).toEqual({ a: 'x', c: 'y' });
  });

  it('returns nothing when nothing is set', () => {
    expect(presentValues({ a: null })).toEqual({});
  });
});
