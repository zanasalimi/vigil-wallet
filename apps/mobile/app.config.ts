import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withAppBuildGradle, withDangerousMod } from 'expo/config-plugins';

/**
 * Expo reads `.env` from the app folder only, but this repo keeps one file at its root. The
 * app's own file wins; variables already set in the shell are never overwritten.
 */
export function loadRootEnv(appDir: string): void {
  if (existsSync(join(appDir, '.env'))) return;
  const rootFile = join(appDir, '..', '..', '.env');
  if (!existsSync(rootFile)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(rootFile, 'utf8')))) {
    process.env[key] ??= value;
  }
}

/**
 * Drops the keys that have no value. Expo's manifest turns a null into `{}`, which the app
 * would then read as a malformed setting instead of one that is not set.
 */
export function presentValues(
  values: Readonly<Record<string, string | null>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== null),
  );
}

const RELEASE_GATE_MARKER = '// vigil-release-gate';

// The committed development server key has a public seed, so a release build that pins it
// would believe forged answers. The gate reads what is about to be packaged, not the flags
// the libraries were meant to be built with.
const RELEASE_GATE = `${RELEASE_GATE_MARKER}
def vigilGatedVariants = []
androidComponents {
    onVariants(selector().all()) { variant ->
        if (variant.debuggable) return
        def name = variant.name.capitalize()
        def merge = "merge\${name}NativeLibs"
        def gate = tasks.register("vigilReleaseGate\${name}", Exec) {
            dependsOn merge
            def core = "\${rootDir}/../modules/core-ffi"
            def script = file("\${core}/scripts/release-gate.mts")
            def sources = ['android/src/main', 'cpp/generated', 'src/generated'].collect { file("\${core}/\${it}") }
            doFirst {
                def merged = tasks.named(merge).get().outputs.files.files.findAll { it.exists() }
                commandLine(['node', script.absolutePath] + (sources + merged)*.absolutePath)
            }
        }
        def packages = ["package\${name}".toString(), "package\${name}Bundle".toString()]
        tasks.configureEach { if (packages.contains(it.name)) it.dependsOn(gate) }
        vigilGatedVariants << [name: variant.name, tasks: packages + merge.toString()]
    }
}
// A renamed task would leave the gate hanging on nothing, so that stops the build here.
afterEvaluate {
    vigilGatedVariants.each { variant ->
        def missing = variant.tasks.findAll { !tasks.names.contains(it) }
        if (missing) {
            throw new GradleException("No release gate for \${variant.name}: missing \${missing.join(', ')}")
        }
    }
}
`;

/** Appends the release gate to the generated app/build.gradle. */
export function addReleaseGate(gradle: string): string {
  return gradle.includes(RELEASE_GATE_MARKER) ? gradle : `${gradle}\n${RELEASE_GATE}`;
}

/**
 * Copies the committed dependency checksums into the generated Android project, where Gradle
 * refuses any artefact that is not listed or does not match. After a dependency change, run
 * `./gradlew --write-verification-metadata sha256 assembleDebug assembleRelease
 * :signer:testDebugUnitTest` in `android/`, then copy the file back.
 */
export function installVerificationMetadata(appDir: string, androidDir: string): void {
  const file = join('gradle', 'verification-metadata.xml');
  mkdirSync(join(androidDir, 'gradle'), { recursive: true });
  copyFileSync(join(appDir, file), join(androidDir, file));
}

loadRootEnv(__dirname);

function fromEnvironment(name: string): string | null {
  const value: unknown = process.env[name];
  return typeof value === 'string' && value !== '' ? value : null;
}

// Adds the values that come from the environment. The rest lives in app.json.
export default ({ config }: ConfigContext): ExpoConfig => {
  const extra: Record<string, unknown> = config.extra ?? {};
  const eas: Record<string, unknown> =
    typeof extra['eas'] === 'object' && extra['eas'] !== null ? { ...extra['eas'] } : {};
  const projectId = fromEnvironment('EAS_PROJECT_ID');
  // Android push needs the Firebase file. It stays outside the repo and is named by the build.
  const googleServicesFile = fromEnvironment('GOOGLE_SERVICES_JSON');
  const expo: ExpoConfig = {
    name: 'Vigil',
    slug: 'vigil',
    ...config,
    ...(config.android === undefined && googleServicesFile === null
      ? {}
      : { android: { ...config.android, ...presentValues({ googleServicesFile }) } }),
    extra: {
      ...extra,
      ...presentValues({
        walletConnectProjectId: fromEnvironment('EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID'),
        walletConnectMetadataUrl: fromEnvironment('EXPO_PUBLIC_WALLETCONNECT_METADATA_URL'),
        backendUrl: fromEnvironment('EXPO_PUBLIC_VIGIL_API_URL'),
        // Development builds only: local forked nodes for end-to-end runs.
        localRpc: fromEnvironment('VIGIL_LOCAL_RPC'),
      }),
      // Left out when unset: the manifest would turn a null into an empty object.
      ...(projectId === null ? {} : { eas: { ...eas, projectId } }),
    },
  };
  const gated = withAppBuildGradle(expo, (gradle) => {
    gradle.modResults.contents = addReleaseGate(gradle.modResults.contents);
    return gradle;
  });
  return withDangerousMod(gated, [
    'android',
    (android) => {
      const { projectRoot, platformProjectRoot } = android.modRequest;
      installVerificationMetadata(projectRoot, platformProjectRoot);
      return android;
    },
  ]);
};
