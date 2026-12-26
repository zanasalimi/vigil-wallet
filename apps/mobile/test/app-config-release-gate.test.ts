import { addReleaseGate } from '../app.config';

const template = "apply plugin: 'com.android.application'\n";

describe('Android release gate', () => {
  it('makes both release packages wait for the gate over the merged native libraries', () => {
    const gradle = addReleaseGate(template);
    expect(gradle.startsWith(template)).toBe(true);
    expect(gradle).toContain("dependsOn 'mergeReleaseNativeLibs'");
    expect(gradle).toContain("name == 'packageRelease' || name == 'packageReleaseBundle'");
    expect(gradle).toContain('modules/core-ffi/scripts/release-gate.mts');
    expect(gradle).toContain('modules/core-ffi/android/src/main');
  });

  it('is added once however often the project is generated', () => {
    const once = addReleaseGate(template);
    expect(addReleaseGate(once)).toBe(once);
  });
});
