import { parsePhraseState } from './phraseField';

describe('parsePhraseState', () => {
  it('keeps whole counts and the flag', () => {
    expect(parsePhraseState({ count: 12, size: 12, complete: true })).toEqual({
      count: 12,
      size: 12,
      complete: true,
    });
    expect(parsePhraseState({ count: 5, size: 24, complete: false })).toEqual({
      count: 5,
      size: 24,
      complete: false,
    });
  });

  it('never calls a short phrase complete', () => {
    expect(parsePhraseState({ count: 11, size: 12, complete: true }).complete).toBe(false);
  });

  it.each([
    null,
    'words',
    { count: -1, size: 12 },
    { count: 2.5, size: 12 },
    { count: 3, size: 13 },
    { count: 25, size: 24 },
  ])('reads %p as an empty phrase', (raw) => {
    expect(parsePhraseState(raw)).toEqual({ count: 0, size: 12, complete: false });
  });

  it('ignores anything else the native side attaches', () => {
    expect(parsePhraseState({ count: 1, size: 12, complete: false, words: ['abandon'] })).toEqual({
      count: 1,
      size: 12,
      complete: false,
    });
  });
});
