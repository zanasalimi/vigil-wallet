import { parsePhraseState } from './phraseField';

describe('parsePhraseState', () => {
  it('keeps whole counts, the flag and the height for twelve words', () => {
    expect(parsePhraseState({ count: 12, size: 12, complete: true, height: 430 })).toEqual({
      count: 12,
      size: 12,
      complete: true,
      height: 430,
    });
  });

  it('keeps the taller height of twenty-four words', () => {
    expect(parsePhraseState({ count: 5, size: 24, complete: false, height: 520 })).toEqual({
      count: 5,
      size: 24,
      complete: false,
      height: 520,
    });
  });

  it('never calls a short phrase complete', () => {
    expect(parsePhraseState({ count: 11, size: 12, complete: true, height: 430 }).complete).toBe(
      false,
    );
  });

  it.each([-1, 2.5, 4001, '430', null])('reads a height of %p as not laid out yet', (height) => {
    expect(parsePhraseState({ count: 1, size: 12, complete: false, height }).height).toBe(0);
  });

  it.each([
    null,
    'words',
    { count: -1, size: 12 },
    { count: 2.5, size: 12 },
    { count: 3, size: 13 },
    { count: 25, size: 24 },
  ])('reads %p as an empty phrase', (raw) => {
    expect(parsePhraseState(raw)).toEqual({ count: 0, size: 12, complete: false, height: 0 });
  });

  it('ignores anything else the native side attaches', () => {
    expect(
      parsePhraseState({ count: 1, size: 12, complete: false, height: 430, words: ['abandon'] }),
    ).toEqual({ count: 1, size: 12, complete: false, height: 430 });
  });
});
