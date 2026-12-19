import { readPhotoCode } from './readPhoto';

const uri = 'file:///photo.jpg';
const discard = () => Promise.resolve();

describe('readPhotoCode', () => {
  it('reports no choice when the picker is closed, without scanning', async () => {
    const scan = jest.fn();
    await expect(
      readPhotoCode({ pick: () => Promise.resolve(null), scan, discard }),
    ).resolves.toEqual({
      kind: 'cancelled',
    });
    expect(scan).not.toHaveBeenCalled();
  });

  it('returns the code in the photo', async () => {
    const scan = jest.fn().mockResolvedValue(['0xabc']);
    await expect(
      readPhotoCode({ pick: () => Promise.resolve(uri), scan, discard }),
    ).resolves.toEqual({
      kind: 'code',
      data: '0xabc',
    });
    expect(scan).toHaveBeenCalledWith(uri);
  });

  it('treats the same code seen twice as one', async () => {
    const scan = () => Promise.resolve(['0xabc', '0xabc']);
    await expect(
      readPhotoCode({ pick: () => Promise.resolve(uri), scan, discard }),
    ).resolves.toEqual({
      kind: 'code',
      data: '0xabc',
    });
  });

  it.each([
    ['no code', []],
    ['two different codes', ['0xabc', '0xdef']],
  ] as const)('finds nothing usable with %s', async (_name, codes) => {
    await expect(
      readPhotoCode({
        pick: () => Promise.resolve(uri),
        scan: () => Promise.resolve(codes),
        discard,
      }),
    ).resolves.toEqual({ kind: 'none' });
  });

  describe('the picked copy', () => {
    const pick = () => Promise.resolve(uri);

    it('is deleted after a successful scan', async () => {
      const discard = jest.fn().mockResolvedValue(undefined);
      await readPhotoCode({ pick, scan: () => Promise.resolve(['0xabc']), discard });
      expect(discard).toHaveBeenCalledWith(uri);
    });

    it('is deleted when the scan fails, and the failure still reaches the caller', async () => {
      const discard = jest.fn().mockResolvedValue(undefined);
      await expect(
        readPhotoCode({ pick, scan: () => Promise.reject(new Error('unreadable')), discard }),
      ).rejects.toThrow('unreadable');
      expect(discard).toHaveBeenCalledWith(uri);
    });

    it('is not asked for when nothing was picked', async () => {
      const discard = jest.fn();
      await readPhotoCode({ pick: () => Promise.resolve(null), scan: jest.fn(), discard });
      expect(discard).not.toHaveBeenCalled();
    });
  });
});
