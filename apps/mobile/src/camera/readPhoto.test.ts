import { readPhotoCode } from './readPhoto';

const uri = 'file:///photo.jpg';

describe('readPhotoCode', () => {
  it('reports no choice when the picker is closed, without scanning', async () => {
    const scan = jest.fn();
    await expect(readPhotoCode({ pick: () => Promise.resolve(null), scan })).resolves.toEqual({
      kind: 'cancelled',
    });
    expect(scan).not.toHaveBeenCalled();
  });

  it('returns the code in the photo', async () => {
    const scan = jest.fn().mockResolvedValue(['0xabc']);
    await expect(readPhotoCode({ pick: () => Promise.resolve(uri), scan })).resolves.toEqual({
      kind: 'code',
      data: '0xabc',
    });
    expect(scan).toHaveBeenCalledWith(uri);
  });

  it('treats the same code seen twice as one', async () => {
    const scan = () => Promise.resolve(['0xabc', '0xabc']);
    await expect(readPhotoCode({ pick: () => Promise.resolve(uri), scan })).resolves.toEqual({
      kind: 'code',
      data: '0xabc',
    });
  });

  it.each([
    ['no code', []],
    ['two different codes', ['0xabc', '0xdef']],
  ] as const)('finds nothing usable with %s', async (_name, codes) => {
    await expect(
      readPhotoCode({ pick: () => Promise.resolve(uri), scan: () => Promise.resolve(codes) }),
    ).resolves.toEqual({ kind: 'none' });
  });
});
