import type { FeedEnvelope } from '../api/flags';
import {
  nativeFilterPort,
  nativeInstallStorage,
  nativeWakeMatcher,
  type NativeInstall,
} from './installNative';

function native(overrides: Partial<NativeInstall> = {}): NativeInstall {
  return {
    installFlagsLoad: () => Promise.resolve(null),
    installFlagsSave: () => Promise.resolve(),
    wakeMatches: () => Promise.resolve(false),
    updateFilter: () => Promise.resolve(''),
    decoyAddress: () => Promise.resolve('0x'),
    ...overrides,
  };
}

describe('nativeInstallStorage', () => {
  it('reads the cache as text and treats an empty or missing one as none', async () => {
    expect(await nativeInstallStorage(native()).load()).toBeNull();
    const empty = native({ installFlagsLoad: () => Promise.resolve('') });
    expect(await nativeInstallStorage(empty).load()).toBeNull();
    const stored = native({ installFlagsLoad: () => Promise.resolve('{"v":1}') });
    expect(await nativeInstallStorage(stored).load()).toBe('{"v":1}');
  });

  it('reports a build without the native signer as a failure, not a crash', async () => {
    const missing = native({
      installFlagsSave: () => {
        throw new Error('unavailable');
      },
    });
    await expect(nativeInstallStorage(missing).save('x')).rejects.toThrow('unavailable');
  });

  it('saves the text it is given', async () => {
    const save = jest.fn(() => Promise.resolve());
    await nativeInstallStorage(native({ installFlagsSave: save })).save('{"v":1}');
    expect(save).toHaveBeenCalledWith('{"v":1}');
  });
});

describe('nativeWakeMatcher', () => {
  const pages: FeedEnvelope[] = [
    { envelope: new Uint8Array([1, 2, 3]), requestHash: new Uint8Array([0xab, 0x01]) },
  ];

  it('hands the pages over as base64 and hex, exactly as fetched', async () => {
    const wakeMatches = jest.fn(() => Promise.resolve(true));
    await expect(nativeWakeMatcher(native({ wakeMatches }))(pages)).resolves.toBe(true);
    expect(wakeMatches).toHaveBeenCalledWith([{ envelope: 'AQID', requestHash: 'ab01' }]);
  });

  it('asks nothing when there are no pages', async () => {
    const wakeMatches = jest.fn(() => Promise.resolve(true));
    await expect(nativeWakeMatcher(native({ wakeMatches }))([])).resolves.toBe(false);
    expect(wakeMatches).not.toHaveBeenCalled();
  });

  it('reads a native failure as no match, never as an alert', async () => {
    const failing = native({ wakeMatches: () => Promise.reject(new Error('no')) });
    await expect(nativeWakeMatcher(failing)(pages)).resolves.toBe(false);
  });
});

describe('nativeFilterPort', () => {
  it('sends each entry with a decimal chain id and returns the new inserts', async () => {
    const updateFilter = jest.fn(() => Promise.resolve('aW5zZXJ0cw=='));
    const port = nativeFilterPort(native({ updateFilter }));
    const address = '0x52908400098527886E0F7030069857D2E4169EE7';
    await expect(port.update('b2xk', [{ chainId: 84532, address }])).resolves.toBe('aW5zZXJ0cw==');
    expect(updateFilter).toHaveBeenCalledWith('b2xk', [{ chainId: '84532', address }]);
  });
});
