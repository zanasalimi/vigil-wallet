import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Libraries such as @noble/hashes read globalThis.crypto once, when they load. If any of them
// loads before the polyfill, WalletConnect later fails with "crypto.getRandomValues must be
// defined" and no dapp can connect.
it('installs crypto.getRandomValues before anything else in the bundle', () => {
  const entry = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8');
  const imports = [...entry.matchAll(/^import\s+'([^']+)';/gm)].map((match) => match[1]);
  expect(imports[0]).toBe('react-native-get-random-values');
});
