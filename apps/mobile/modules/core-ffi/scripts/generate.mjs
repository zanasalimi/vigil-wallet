// Builds crates/core-ffi and generates the React Native module around it.
//
//   node scripts/generate.mjs typescript   JavaScript and C++ bindings only (CI, typecheck)
//   node scripts/generate.mjs android      plus the Android libraries and Kotlin bindings
//   node scripts/generate.mjs ios          plus the iOS xcframework and Swift bindings
//
// Add --release to android or ios for libraries that ship; without it they are debug builds.
//
// Set VIGIL_DEV_FIXTURES=1 for a development build that pins the development server key.
//
// The native libraries are built with the signer surface, which native code needs. The
// JavaScript and C++ bindings are always generated from a host build without it, so the
// functions it adds have no path from JavaScript.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { nativeBuildArgs, withReleaseKeepRules } from './native-build.mts';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(packageDir, '../../../..');
// Release is the default. The development key only gets into a build that asks for it.
const config = process.env.VIGIL_DEV_FIXTURES === '1' ? 'ubrn.dev.yaml' : 'ubrn.config.yaml';
const namespace = 'vigil_core_ffi';

const platform = process.argv[2];
if (!['typescript', 'android', 'ios'].includes(platform ?? '')) {
  process.stderr.write('usage: generate.mjs typescript|android|ios [--release]\n');
  process.exit(2);
}

function run(command, args, cwd = packageDir) {
  execFileSync(command, args, { cwd, stdio: 'inherit' });
}

// The generator ships as Rust source and compiles itself on first use. Its dependencies are
// resolved from the lockfile committed next to this script, not from whatever is newest.
const require = createRequire(import.meta.url);
const ubrnDir = dirname(require.resolve('uniffi-bindgen-react-native/package.json'));
const ubrnLock = join(ubrnDir, 'Cargo.lock');
if (!existsSync(ubrnLock)) {
  copyFileSync(join(packageDir, 'scripts', 'ubrn.Cargo.lock'), ubrnLock);
}
const ubrnCli = join(ubrnDir, 'bin', 'cli.cjs');
const ubrn = (args, cwd = packageDir) => run(process.execPath, [ubrnCli, ...args], cwd);

// The CMake that Android Studio installs by default (3.22) writes object paths that overrun
// the Windows path limit for this project. 3.31 handles long paths.
const cmakeVersion = '3.31.6';

function pinCmake() {
  const gradle = join(packageDir, 'android', 'build.gradle');
  const source = readFileSync(gradle, 'utf8');
  const pinned = source.replace(
    /path "CMakeLists\.txt"(?!\s*version)/,
    `path "CMakeLists.txt"
      version "${cmakeVersion}"`,
  );
  if (pinned === source && !source.includes(`version "${cmakeVersion}"`)) {
    throw new Error('Could not pin the CMake version in the generated build.gradle');
  }
  writeFileSync(gradle, pinned);
}

// The pod compiles the Swift bindings next to the C++ turbo module. Swift builds a module from
// every public header, and the turbo module headers pull in C++ that Swift cannot read, so
// they stay private. Swift reaches the Rust symbols through the xcframework's own module.
function hidePodHeaders() {
  const podspec = join(packageDir, 'CoreFfi.podspec');
  const source = readFileSync(podspec, 'utf8');
  if (source.includes('s.private_header_files')) {
    return;
  }
  const patched = source.replace(
    /^(\s*)s\.vendored_frameworks/m,
    '$1s.private_header_files = "ios/**/*.h", "cpp/**/*.{h,hpp}"\n$1s.vendored_frameworks',
  );
  if (patched === source) {
    throw new Error('Could not mark the C++ headers private in the generated podspec');
  }
  writeFileSync(podspec, patched);
}

function keepNativeBindings() {
  const rules = join(packageDir, 'android', 'proguard-rules.pro');
  writeFileSync(rules, withReleaseKeepRules(readFileSync(rules, 'utf8'), namespace));
}

if (platform === 'android' || platform === 'ios') {
  ubrn(nativeBuildArgs(platform, config, process.argv.slice(3)));
}

run('cargo', ['build', '--locked', '--package', 'vigil-core-ffi'], repoRoot);
const hostLibrary = {
  win32: `${namespace}.dll`,
  darwin: `lib${namespace}.dylib`,
  linux: `lib${namespace}.so`,
}[process.platform];
if (hostLibrary === undefined) {
  process.stderr.write(`unsupported host platform: ${process.platform}\n`);
  process.exit(1);
}
// Library mode reads the workspace metadata, so this step runs from the repository root.
ubrn(
  [
    'generate',
    'jsi',
    'bindings',
    '--library',
    '--no-format',
    '--ts-dir',
    join(packageDir, 'src', 'generated'),
    '--cpp-dir',
    join(packageDir, 'cpp', 'generated'),
    join(repoRoot, 'target', 'debug', hostLibrary),
  ],
  repoRoot,
);
ubrn(['generate', 'jsi', 'turbo-module', '--config', config, '--native-bindings', namespace]);
if (platform === 'android') {
  pinCmake();
  keepNativeBindings();
} else if (platform === 'ios') {
  hidePodHeaders();
}
