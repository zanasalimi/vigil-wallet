import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The app ships no over-the-air update channel: every JavaScript change goes through a
// reviewed store release, so a compromised update server cannot replace signing screens.
const appRoot = join(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const appJson = JSON.parse(readFileSync(join(appRoot, 'app.json'), 'utf8')) as {
  expo: Record<string, unknown>;
};

describe('over-the-air updates', () => {
  it('expo-updates is not a dependency', () => {
    expect(Object.keys(manifest.dependencies)).not.toContain('expo-updates');
    expect(Object.keys(manifest.devDependencies)).not.toContain('expo-updates');
  });

  it('expo-updates is not installed', () => {
    expect(existsSync(join(appRoot, 'node_modules', 'expo-updates'))).toBe(false);
    expect(existsSync(join(appRoot, '..', '..', 'node_modules', 'expo-updates'))).toBe(false);
  });

  it('the app config has no update settings', () => {
    expect(appJson.expo).not.toHaveProperty('updates');
    expect(appJson.expo).not.toHaveProperty('runtimeVersion');
    expect(JSON.stringify(appJson.expo['plugins'] ?? [])).not.toContain('expo-updates');
  });
});

describe('architecture', () => {
  it('uses the new architecture', () => {
    expect(appJson.expo['newArchEnabled']).not.toBe(false);
  });
});

describe('background notifications', () => {
  it('turns on the iOS remote-notification background mode', () => {
    const plugins = appJson.expo['plugins'] as unknown[];
    expect(plugins).toContainEqual([
      'expo-notifications',
      { enableBackgroundRemoteNotifications: true },
    ]);
  });

  it('starts from an entry file that defines the wake task before the router', () => {
    const main = (
      JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as { main: string }
    ).main;
    const entry = readFileSync(join(appRoot, main), 'utf8');
    expect(entry.indexOf('./src/push/wakeTask')).toBeGreaterThanOrEqual(0);
    expect(entry.indexOf('./src/push/wakeTask')).toBeLessThan(entry.indexOf('expo-router/entry'));
  });
});

describe('permissions', () => {
  it('asks iOS for no photo library access, since the system picker needs none', () => {
    const plugins = (appJson.expo['plugins'] ?? []) as unknown[];
    const picker = plugins.find(
      (entry) => Array.isArray(entry) && entry[0] === 'expo-image-picker',
    );
    expect(picker).toEqual([
      'expo-image-picker',
      expect.objectContaining({ photosPermission: false }),
    ]);
  });

  it('does not let the image picker plugin remove the camera permission the scanner needs', () => {
    const plugins = (appJson.expo['plugins'] ?? []) as unknown[];
    const picker = plugins.find(
      (entry) => Array.isArray(entry) && entry[0] === 'expo-image-picker',
    ) as [string, Record<string, unknown>];
    expect(picker[1]['cameraPermission']).not.toBe(false);
    const android = appJson.expo['android'] as { blockedPermissions?: string[] };
    expect(android.blockedPermissions ?? []).not.toContain('android.permission.CAMERA');
  });

  it('blocks the overlay and storage permissions that dev tooling adds to test builds', () => {
    const android = appJson.expo['android'] as { blockedPermissions?: string[] };
    expect(android.blockedPermissions).toEqual(
      expect.arrayContaining([
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
      ]),
    );
  });
});
