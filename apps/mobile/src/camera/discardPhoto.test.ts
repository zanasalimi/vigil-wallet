import { discardPickedCopy, isInsideDirectory } from './discardPhoto';

const cache = 'file:///data/user/0/app.vigil/cache/';

describe('discardPickedCopy', () => {
  it('removes a copy inside the cache', async () => {
    const remove = jest.fn();
    await discardPickedCopy(`${cache}ImagePicker/a.jpg`, cache, remove);
    expect(remove).toHaveBeenCalledWith(`${cache}ImagePicker/a.jpg`);
  });

  it.each([
    ['the user own photo', 'file:///storage/emulated/0/DCIM/a.jpg'],
    ['another app directory', 'file:///data/user/0/app.vigil/files/wallet.db'],
    ['a sibling that only shares the prefix', 'file:///data/user/0/app.vigil/cache-old/a.jpg'],
    ['a climb out of the cache', `${cache}../files/wallet.db`],
    ['an encoded climb', `${cache}%2e%2e/files/wallet.db`],
    ['a content uri', 'content://media/external/images/1'],
    ['the cache itself', cache],
  ])('leaves %s alone', async (_name, uri) => {
    const remove = jest.fn();
    await discardPickedCopy(uri, cache, remove);
    expect(remove).not.toHaveBeenCalled();
  });

  it('swallows a failed delete', async () => {
    await expect(
      discardPickedCopy(`${cache}a.jpg`, cache, () => {
        throw new Error('gone');
      }),
    ).resolves.toBeUndefined();
  });

  it('accepts a cache uri given without a trailing slash', () => {
    expect(isInsideDirectory(`${cache}a.jpg`, cache.slice(0, -1))).toBe(true);
  });
});
