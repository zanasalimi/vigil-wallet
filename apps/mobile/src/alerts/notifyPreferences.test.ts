import { createStore } from '../store/store';
import { emptyInstallFlags, encodeInstallFlags, type InstallStorage } from './cache';
import { setNotifyPreference } from './notifyPreferences';

function storageOf(initial: string | null) {
  const saved: string[] = [];
  const storage: InstallStorage = {
    load: () => Promise.resolve(initial),
    save: (text) => {
      saved.push(text);
      return Promise.resolve();
    },
  };
  return { storage, saved };
}

describe('setNotifyPreference', () => {
  it('saves the choice and leaves the other kind alone', async () => {
    const { storage, saved } = storageOf(null);
    const install = createStore(emptyInstallFlags);
    await setNotifyPreference(install, storage, 'hack', false);
    expect(install.get().notify).toEqual({ hack: false, activity: true });
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0] ?? '')).toMatchObject({ notify: { hack: false, activity: true } });
  });

  it('reads the cache a background wake left before it saves, so flags are not wiped', async () => {
    const onDisk = encodeInstallFlags({ ...emptyInstallFlags, cursor: '42' });
    const { storage, saved } = storageOf(onDisk);
    const install = createStore(emptyInstallFlags);
    await setNotifyPreference(install, storage, 'activity', false);
    expect(install.get().cursor).toBe('42');
    expect(JSON.parse(saved[0] ?? '')).toMatchObject({ cursor: '42' });
  });

  it('keeps the choice in memory on a build with no storage', async () => {
    const install = createStore(emptyInstallFlags);
    await setNotifyPreference(install, null, 'activity', false);
    expect(install.get().notify.activity).toBe(false);
  });
});
