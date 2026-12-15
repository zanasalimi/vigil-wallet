// The signer is the only code that touches keys, PINs and recovery words, so what
// JavaScript can reach is pinned here: the exported names, the names registered by the
// Kotlin and Swift modules, and the absence of anything that could carry a secret.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import * as signer from '../index';

const moduleDir = join(__dirname, '..');
const read = (path: string): string => readFileSync(join(moduleDir, path), 'utf8');

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const indexSource = read('index.ts');

function interfaceMethods(block: RegExpExecArray | null): string[] {
  if (block?.[1] === undefined) throw new Error('native interface not found');
  return [...block[1].matchAll(/^ {2}(\w+)\(/gm)].map((match) => match[1] ?? '');
}

function nativeMethods(): string[] {
  return [
    ...interfaceMethods(/interface SignerModule \{([\s\S]*?)\n\}/.exec(indexSource)),
    ...interfaceMethods(/interface FlowsModule \{([\s\S]*?)\n\}/.exec(indexSource)),
    ...interfaceMethods(/interface AlertsModule \{([\s\S]*?)\n\}/.exec(indexSource)),
  ].sort();
}

function registered(path: string, pattern: RegExp): string[] {
  return [...read(path).matchAll(pattern)].map((match) => match[1] ?? '').sort();
}

describe('signer JavaScript surface', () => {
  it('exports exactly the reviewed functions and nothing else', () => {
    expect(Object.keys(signer).sort()).toEqual(
      [
        'SignerUnavailableError',
        'address',
        'biometricKind',
        'biometricsChanged',
        'biometricsEnrolled',
        'biometricsOffByChange',
        'bookHealth',
        'bookSlotPlan',
        'capabilities',
        'changePassword',
        'checkGuardianWords',
        'checkSeed',
        'decoyAddress',
        'deviceFactsLoad',
        'deviceFactsSave',
        'deviceIntegrity',
        'devFixtures',
        'disableBiometrics',
        'discardSeed',
        'enrolBiometrics',
        'erase',
        'exportBackup',
        'generateSeed',
        'guardianCancel',
        'guardianCancelReads',
        'guardianKeyAddresses',
        'guardianSweep',
        'guardianWordsChecked',
        'installFlagsLoad',
        'installFlagsSave',
        'isUnlocked',
        'lock',
        'lockoutRemainingMs',
        'markOwnPrompt',
        'ownPromptAgeMs',
        'onDeviceLock',
        'openStore',
        'pairAbandon',
        'pairAccept',
        'pairBeginGuardian',
        'pairBeginMain',
        'pairBeginReplacement',
        'pairCancel',
        'pairCompare',
        'pairFrames',
        'pairForget',
        'pairJoin',
        'pairJoinMoved',
        'pairMove',
        'pairPlan',
        'pairRecover',
        'pairVaultCode',
        'pairRelease',
        'pairReleaseAccept',
        'pairReleaseApprove',
        'pairReleaseRead',
        'pairReplaced',
        'pairVerified',
        'pairings',
        'passwordRequired',
        'pickSeed',
        'provision',
        'removeSecondPassword',
        'reservedAccounts',
        'restoreBackup',
        'restoreGuardianWords',
        'revealSeed',
        'sealBackup',
        'sealStore',
        'setSecondPassword',
        'setScreenSecure',
        'showGuardianWords',
        'showRecoveryPhrase',
        'sign',
        'triesLeft',
        'unlock',
        'updateFilter',
        'vaultLimits',
        'wakeMatches',
        'walletExists',
        'VigilSecretField',
      ].sort(),
    );
  });

  it('is registered by the Android module under the same names', () => {
    const names = registered(
      'android/src/main/java/app/vigil/signer/SignerModule.kt',
      /^\s*(?:Async)?Function\("(\w+)"\)/gm,
    );
    expect(names).toEqual(nativeMethods());
  });

  it('is registered by the iOS module under the same names', () => {
    const names = registered(
      'ios/SignerModule.swift',
      /^\s*(?:AsyncFunction|Function)\("(\w+)"\)/gm,
    );
    expect(names).toEqual(nativeMethods());
  });

  it('has no name or type that could carry key material, a password or a word', () => {
    // String literals are outcomes and tags, not values; only identifiers can carry data.
    const code = withoutComments(indexSource).replace(/'[^']*'/g, "''");
    const forbidden =
      /\b\w*(pin|password|passphrase|passcode|mnemonic|entropy|privateKey|secret|words?)\w*\b/i;
    // Flow names, a flag, a count and the field's outcome types, not values: nothing here
    // holds a password or a word.
    const allowed = new Set([
      'changePassword',
      'ChangePasswordResult',
      'setSecondPassword',
      'removeSecondPassword',
      'SecondPasswordResult',
      'passwordRequired',
      'mustSetPassword',
      'showRecoveryPhrase',
      'showGuardianWords',
      'guardianWordsChecked',
      'restoreGuardianWords',
      'GuardianWordsResult',
      'GuardianWordsCheckResult',
      'checkGuardianWords',
      'GuardianWordsRestoreResult',
      'wordCount',
      'VigilSecretField',
      'VigilSecretFieldProps',
      'SecretFieldState',
      'SecretOutcome',
      'SecretPurpose',
      'SecretSubmitLabel',
      'secretField',
    ]);
    const offenders = (code.match(new RegExp(forbidden, 'gi')) ?? []).filter(
      (name) => !allowed.has(name),
    );
    expect(offenders).toEqual([]);
  });

  it('never returns key material from a result type', () => {
    const code = withoutComments(indexSource);
    // The only bytes that leave are the signature and the opened persona document.
    const byteFields = [...code.matchAll(/^\s+(\w+): string;/gm)].map((match) => match[1]);
    expect(byteFields.filter((field) => /key|seed|secret/i.test(field ?? ''))).toEqual([]);
  });

  it('reports an unavailable signer instead of pretending to sign', () => {
    expect(() => signer.capabilities()).toThrow(signer.SignerUnavailableError);
    expect(signer.devFixtures()).toBeNull();
  });

  it('reports unknown integrity when there is no signer, never clean', async () => {
    await expect(signer.deviceIntegrity()).resolves.toEqual({
      device: 'unknown',
      app: 'unknown',
      signals: [],
    });
  });
});
