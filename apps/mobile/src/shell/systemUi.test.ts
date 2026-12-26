import { systemUiOpen, withSystemUi } from './systemUi';

afterEach(() => {
  jest.useRealTimers();
});

describe('withSystemUi', () => {
  it('is open while the call runs and for a short moment after it returns', async () => {
    jest.useFakeTimers({ now: 1_000_000 });
    expect(systemUiOpen()).toBe(false);
    let seen = false;
    const result = await withSystemUi(() => {
      seen = systemUiOpen();
      return Promise.resolve('picked');
    });
    expect(result).toBe('picked');
    expect(seen).toBe(true);
    expect(systemUiOpen()).toBe(true);
    jest.setSystemTime(1_002_000);
    expect(systemUiOpen()).toBe(false);
  });

  it('closes again when the call throws, and passes the error on', async () => {
    jest.useFakeTimers({ now: 5_000_000 });
    await expect(withSystemUi(() => Promise.reject(new Error('dismissed')))).rejects.toThrow(
      'dismissed',
    );
    jest.setSystemTime(5_002_000);
    expect(systemUiOpen()).toBe(false);
  });
});
