import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The default storage of the WalletConnect client is shared by every persona and lives
// outside the sealed persona store. Nothing in the app may import it or its backends.
const forbidden = [
  '@react-native-async-storage/async-storage',
  '@walletconnect/keyvaluestorage',
  'react-native-mmkv',
  'unstorage',
  'idb-keyval',
];

const appRoot = join(__dirname, '..', '..');

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('WalletConnect storage isolation', () => {
  it.each(forbidden)('no app source imports %s', (name) => {
    const offenders = [join(appRoot, 'src'), join(appRoot, 'app')]
      .flatMap(sources)
      .filter((file) => readFileSync(file, 'utf8').includes(name));
    expect(offenders).toEqual([]);
  });

  it('declares none of the default backends as a dependency', () => {
    const manifest = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(manifest.dependencies).filter((name) => forbidden.includes(name))).toEqual(
      [],
    );
  });

  it('never uses a global key-value store from the walletconnect module', () => {
    const offenders = sources(__dirname).filter((file) =>
      /\b(localStorage|AsyncStorage|MMKV|SecureStore)\b/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
