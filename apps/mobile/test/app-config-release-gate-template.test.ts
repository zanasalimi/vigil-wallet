import { addReleaseGate } from '../app.config';

// These read the Gradle text only. The gate's behaviour is checked by building the app.
const template = "apply plugin: 'com.android.application'\n";

describe('Android release gate template', () => {
  const gradle = addReleaseGate(template);

  it('attaches through the variant API to every variant that is not debuggable', () => {
    expect(gradle.startsWith(template)).toBe(true);
    expect(gradle).toContain('androidComponents');
    expect(gradle).toContain('onVariants(selector().all())');
    expect(gradle).toContain('if (variant.debuggable) return');
    expect(gradle).not.toContain("name == 'packageRelease'");
  });

  it('stops configuration when a gated variant has no task to hang the gate on', () => {
    expect(gradle).toContain('throw new GradleException');
  });

  it('scans the generated bindings and the module sources', () => {
    expect(gradle).toContain("['android/src/main', 'cpp/generated', 'src/generated']");
    expect(gradle).toContain('/scripts/release-gate.mts');
    expect(gradle).toContain('modules/core-ffi');
  });

  it('is added once however often the project is generated', () => {
    expect(addReleaseGate(gradle)).toBe(gradle);
  });
});
