import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Screens that are deliberately without a back control: tab roots, forced steps, terminal
// results (their only way out is Done and the system back) and the lock gate. Everything else that opens on top of another screen must have one.
const withoutBack = new Set([
  'src/guardian/GuardianWordsGate.tsx',
  'src/onboarding/StepLayout.tsx',
  'src/screens/AccountGate.tsx',
  'src/screens/AlertsScreen.tsx', // the kit draws no back control on the alert center; the system back and swipe leave it
  'src/screens/ApprovalsView.tsx',
  'src/screens/HomeScreen.tsx',
  'src/screens/SecondPasswordReadyScreen.tsx',
  'src/screens/SettingsScreen.tsx',
  'src/vaultbook/actions/MigrationView.tsx',
  'src/vaultbook/pair/PairingView.tsx',
  'src/vaultbook/tab/VaultTabView.tsx',
  'src/vaultbook/withdraw/WithdrawDone.tsx',
  'src/vaultbook/withdraw/WithdrawView.tsx',
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'gallery' ? [] : sources(path);
    return name.endsWith('.tsx') && !name.endsWith('.test.tsx') ? [path] : [];
  });
}

describe('pushed screens', () => {
  const root = join(__dirname, '..', '..');
  const files = sources(join(root, 'src'));

  it('every shared Screen opened on top of another one passes a back handler', () => {
    const missing = files.flatMap((file) => {
      const relative = file.slice(root.length + 1).replace(/\\/gu, '/');
      if (withoutBack.has(relative)) return [];
      const text = readFileSync(file, 'utf8');
      return [...text.matchAll(/<Screen\b([^>]*)>/gu)].flatMap((match) =>
        (match[1] ?? '').includes('onBack') ? [] : [relative],
      );
    });
    expect(missing).toEqual([]);
  });

  it('no screen draws its own header around the system safe area', () => {
    const own = files
      .filter((file) => readFileSync(file, 'utf8').includes('SafeAreaView'))
      .map((file) => file.slice(root.length + 1).replace(/\\/gu, '/'))
      .filter((file) => !/ComponentGallery|LockScreen|Screen\.tsx$/u.test(file));
    expect(own).toEqual([]);
  });
});
