import type { FlagsResult } from '../api/flags';
import type { NativeInstall } from '../alerts/installNative';
import type { NotificationsPort } from './port';
import { createWakeSources } from './wakeSources';

const notifications = { showAlertNotification: () => Promise.resolve() } as NotificationsPort;
const feed: FlagsResult = { ok: false, reason: 'offline' };

function native(overrides: Partial<NativeInstall> = {}): NativeInstall {
  return {
    installFlagsLoad: () => Promise.resolve('{"v":1}'),
    installFlagsSave: () => Promise.resolve(),
    wakeMatches: () => Promise.resolve(true),
    updateFilter: () => Promise.resolve(''),
    decoyAddress: () => Promise.resolve('0x'),
    ...overrides,
  };
}

describe('createWakeSources', () => {
  it('has nothing to match against in a build without the native signer', () => {
    expect(
      createWakeSources({ fetch: () => Promise.resolve(feed), native: null, notifications }),
    ).toBeNull();
  });

  it('has nobody to notify in a build without a notification service', () => {
    expect(
      createWakeSources({
        fetch: () => Promise.resolve(feed),
        native: native(),
        notifications: null,
      }),
    ).toBeNull();
  });

  it('reads the install cache, matches in the core and fetches from the given cursor', async () => {
    const fetch = jest.fn(() => Promise.resolve(feed));
    const wakeMatches = jest.fn(() => Promise.resolve(true));
    const sources = createWakeSources({
      fetch,
      native: native({ wakeMatches }),
      notifications,
    });
    if (sources === null) throw new Error('expected sources');
    await expect(sources.storage.load()).resolves.toBe('{"v":1}');
    await sources.fetch('7');
    expect(fetch).toHaveBeenCalledWith('7');
    const page = { envelope: new Uint8Array([1]), requestHash: new Uint8Array([2]) };
    await expect(sources.matcher([page])).resolves.toBe(true);
    expect(wakeMatches).toHaveBeenCalledWith([{ envelope: 'AQ==', requestHash: '02' }]);
    expect(sources.notifications).toBe(notifications);
  });
});
