import type {
  BackupExportResult,
  BackupSealResult,
  BiometricDisableResult,
  BiometricEnrolResult,
  BiometricSensor,
  ChangePasswordResult,
  EraseAuth,
  EraseResult,
  GuardianWordsCheckResult,
  GuardianWordsResult,
  PairFailed,
  PairFramesResult,
  PairForgetResult,
  PairingBook,
  PairRecoverResult,
  RecoveredVaultInput,
  ImportPhraseResult,
  PickSeedResult,
  ProvisionResult,
  RecoveryPhraseResult,
  RestoreResult,
  RevealResult,
  SecondPasswordResult,
  SeedCheckResult,
  SeedHandle,
  SignerCapabilities,
  UnlockResult,
} from '../../modules/signer';
import type { DeviceIntegrity } from '../../modules/signer';
import type { Vault } from '../../src/vault/vault';

export interface FakeVaultOptions {
  exists?: boolean;
  /** Base64 documents the sealed store opens to, by slot. */
  stores?: Readonly<Record<'A' | 'B', string>>;
  /** Which slot the next PIN opens. The app never learns it; only the test does. */
  slot?: 'A' | 'B';
  capabilities?: SignerCapabilities;
  /** The pairing book the signer holds; empty when absent. */
  book?: PairingBook;
  reserved?: number[];
  /** What the handover frame request answers; it fails as unavailable when absent. */
  move?: PairFramesResult;
  /** What the signer answers when asked to pin a recovered vault. */
  recover?: PairRecoverResult;
  /** What the signer answers when asked to forget a vault. */
  forget?: PairForgetResult;
  integrity?: DeviceIntegrity;
  biometricKind?: BiometricSensor;
  /** The device-warning signal set already seen, as the install-level slot holds it. */
  deviceFacts?: number | null;
}

export type FakeVault = Vault & {
  /** Every call, in order, with the name only: nothing a call returned or was given. */
  calls: string[];
  /** What `pairRecover` was asked: the vault as read from the chain and the raw reads. */
  recovered: { vault: RecoveredVaultInput; snapshot: string[] }[];
  /** The vaults `pairForget` was asked about, as chain id and Safe. */
  forgotten: { chainId: string; safe: string }[];
  sealed: string[];
  /** Tokens of the writes that were accepted, in order. */
  sealedTokens: string[];
  unlocked: boolean;
  exists: boolean;
  lockout: number;
  /** True after a restart or 72 hours: the lock screen then shows the field and no biometric prompt. */
  passwordNeeded: boolean;
  /** The enrolled biometrics changed since the last password unlock. */
  biometricsChangedFlag: boolean;
  /** Biometrics are off because they changed; Settings says so until they are turned on again. */
  offByChange: boolean;
  /** What the native counter says is left before the first wait. */
  triesLeftValue: number | null;
  /** The install-level device-warning slot. */
  deviceFacts: number | null;
  /** Locks the way the native screen-off does: the phone locks, then the app hears of it. */
  fireDeviceLock: () => void;
  results: {
    unlock: UnlockResult;
    provision: ProvisionResult;
    reveal: RevealResult;
    check: SeedCheckResult;
    pick: PickSeedResult;
    importedPhrase: ImportPhraseResult;
    duress: SecondPasswordResult;
    removeSecond: SecondPasswordResult;
    sealBackup: BackupSealResult;
    exportBackup: BackupExportResult;
    restore: RestoreResult;
    erase: EraseResult;
    enrol: BiometricEnrolResult;
    disable: BiometricDisableResult;
    showGuardian: GuardianWordsResult;
    checkGuardian: GuardianWordsCheckResult;
    changePassword: ChangePasswordResult;
    phrase: RecoveryPhraseResult;
  };
};

const handle = 'seed-1' as SeedHandle;
const notAvailable: PairFailed = { status: 'failed', reason: 'not_available' };

/** A native signer stand-in that records the order of calls and answers with set outcomes. */
export function fakeVault(options: FakeVaultOptions = {}): FakeVault {
  const stores = options.stores ?? { A: '', B: '' };
  const slot = options.slot ?? 'A';
  const calls: string[] = [];
  const recovered: FakeVault['recovered'] = [];
  const forgotten: FakeVault['forgotten'] = [];
  let opens = 0;
  let token = '';
  const lockListeners = new Set<() => void>();
  const fake: FakeVault = {
    calls,
    recovered,
    forgotten,
    sealed: [],
    sealedTokens: [],
    unlocked: false,
    exists: options.exists ?? true,
    lockout: 0,
    passwordNeeded: false,
    biometricsChangedFlag: false,
    offByChange: false,
    triesLeftValue: null,
    deviceFacts: options.deviceFacts ?? null,
    fireDeviceLock: () => {
      fake.unlocked = false;
      lockListeners.forEach((listener) => {
        listener();
      });
    },
    results: {
      unlock: { status: 'unlocked', mustSetPassword: false },
      provision: { status: 'provisioned', presenceKeys: true },
      reveal: 'done',
      check: 'passed',
      pick: { status: 'imported', handle },
      importedPhrase: { status: 'imported', handle },
      duress: 'set',
      removeSecond: 'removed',
      sealBackup: { status: 'sealed' },
      exportBackup: 'exported',
      restore: { status: 'restored' },
      erase: 'erased',
      enrol: 'enrolled',
      disable: 'disabled',
      showGuardian: 'checked',
      checkGuardian: 'checked',
      changePassword: 'changed',
      phrase: 'done',
    },
    capabilities: () =>
      options.capabilities ?? { screenLock: true, biometrics: 'enrolled', hardware: 'strongbox' },
    deviceIntegrity: () =>
      Promise.resolve(options.integrity ?? { device: 'clean', app: 'verified', signals: [] }),
    passwordRequired: () => fake.passwordNeeded,
    walletExists: () => fake.exists,
    isUnlocked: () => fake.unlocked,
    lockoutRemainingMs: () => fake.lockout,
    biometricsEnrolled: () => true,
    biometricKind: () => options.biometricKind ?? 'face',
    biometricsChanged: () => fake.biometricsChangedFlag,
    biometricsOffByChange: () => fake.offByChange,
    triesLeft: () => fake.triesLeftValue,
    deviceFactsLoad: () => Promise.resolve(fake.deviceFacts),
    deviceFactsSave: (signalSet) => {
      calls.push('deviceFactsSave');
      fake.deviceFacts = signalSet;
      return Promise.resolve();
    },
    onDeviceLock: (listener) => {
      lockListeners.add(listener);
      return () => {
        lockListeners.delete(listener);
      };
    },
    generateSeed: () => {
      calls.push('generateSeed');
      return Promise.resolve(handle);
    },
    revealSeed: () => {
      calls.push('revealSeed');
      return Promise.resolve(fake.results.reveal);
    },
    checkSeed: () => {
      calls.push('checkSeed');
      return Promise.resolve(fake.results.check);
    },
    pickSeed: () => {
      calls.push('pickSeed');
      return Promise.resolve(fake.results.pick);
    },
    importPhrase: () => {
      calls.push('importPhrase');
      return Promise.resolve(fake.results.importedPhrase);
    },
    discardSeed: () => {
      calls.push('discardSeed');
      return Promise.resolve();
    },
    provision: () => {
      calls.push('provision');
      if (fake.results.provision.status === 'provisioned') {
        fake.exists = true;
        fake.unlocked = true;
      }
      return Promise.resolve(fake.results.provision);
    },
    setSecondPassword: () => {
      calls.push('setSecondPassword');
      return Promise.resolve(fake.results.duress);
    },
    removeSecondPassword: () => {
      calls.push('removeSecondPassword');
      return Promise.resolve(fake.results.removeSecond);
    },
    unlock: () => {
      calls.push('unlock');
      fake.unlocked = fake.results.unlock.status === 'unlocked';
      return Promise.resolve(fake.results.unlock);
    },
    lock: () => {
      calls.push('lock');
      token = '';
      fake.unlocked = false;
      return Promise.resolve();
    },
    enrolBiometrics: () => {
      calls.push('enrolBiometrics');
      return Promise.resolve(fake.results.enrol);
    },
    disableBiometrics: () => {
      calls.push('disableBiometrics');
      return Promise.resolve(fake.results.disable);
    },
    changePassword: () => {
      calls.push('changePassword');
      return Promise.resolve(fake.results.changePassword);
    },
    showRecoveryPhrase: () => {
      calls.push('showRecoveryPhrase');
      return Promise.resolve(fake.results.phrase);
    },
    setScreenSecure: (secure) => {
      calls.push(`setScreenSecure:${String(secure)}`);
    },
    pairings: () =>
      Promise.resolve({
        status: 'ok',
        book: options.book ?? { pairings: [], vaults: [], successors: [] },
      }),
    bookHealth: () => Promise.resolve({ status: 'ok' }),
    reservedAccounts: () => Promise.resolve(options.reserved ?? []),
    vaultLimits: () => ({ owned: 4, guarded: 8 }),
    bookSlotPlan: () => Promise.resolve(notAvailable),
    guardianKeyAddresses: () => Promise.resolve([]),
    pairBeginMain: () => Promise.resolve(notAvailable),
    pairBeginGuardian: () => Promise.resolve(notAvailable),
    pairBeginReplacement: () => Promise.resolve(notAvailable),
    pairFrames: () => Promise.resolve(notAvailable),
    pairAccept: () => Promise.resolve(notAvailable),
    pairCompare: () => Promise.resolve(notAvailable),
    pairPlan: () => Promise.resolve(notAvailable),
    pairJoin: () => Promise.resolve(notAvailable),
    pairJoinMoved: () => Promise.resolve(notAvailable),
    pairRelease: () => Promise.resolve(notAvailable),
    pairReleaseRead: () => Promise.resolve(notAvailable),
    pairReleaseApprove: () => Promise.resolve(notAvailable),
    pairReleaseAccept: () => Promise.resolve(notAvailable),
    pairCancel: () => Promise.resolve(),
    guardianCancelReads: () => Promise.resolve(notAvailable),
    guardianCancel: () => Promise.resolve(notAvailable),
    guardianSweep: () => Promise.resolve(notAvailable),
    pairVerified: () => Promise.resolve({ status: 'ok' }),
    pairMove: () => Promise.resolve(options.move ?? notAvailable),
    pairVaultCode: () => Promise.resolve(options.move ?? notAvailable),
    pairReplaced: () => Promise.resolve({ status: 'ok' }),
    pairRecover: (vault, snapshot) => {
      recovered.push({ vault, snapshot });
      return Promise.resolve(options.recover ?? { status: 'pinned' });
    },
    pairForget: (chainId, safe) => {
      forgotten.push({ chainId, safe });
      return Promise.resolve(options.forget ?? { status: 'forgotten' });
    },
    pairAbandon: () => Promise.resolve({ status: 'ok' }),
    guardianWordsChecked: () => Promise.resolve(true),
    showGuardianWords: () => {
      calls.push('showGuardianWords');
      return Promise.resolve(fake.results.showGuardian);
    },
    checkGuardianWords: () => {
      calls.push('checkGuardianWords');
      return Promise.resolve(fake.results.checkGuardian);
    },
    restoreGuardianWords: () => {
      calls.push('restoreGuardianWords');
      return Promise.resolve('restored');
    },
    openStore: () => {
      calls.push('openStore');
      opens += 1;
      token = `token-${String(opens)}`;
      return Promise.resolve({ token, document: stores[slot] });
    },
    sealStore: (presented, document) => {
      calls.push('sealStore');
      if (!fake.unlocked || presented !== token) return Promise.reject(new Error('Locked'));
      fake.sealed.push(document);
      fake.sealedTokens.push(presented);
      return Promise.resolve();
    },
    sealBackup: () => {
      calls.push('sealBackup');
      return Promise.resolve(fake.results.sealBackup);
    },
    exportBackup: () => {
      calls.push('exportBackup');
      return Promise.resolve(fake.results.exportBackup);
    },
    restoreBackup: () => {
      calls.push('restoreBackup');
      if (fake.results.restore.status === 'restored') {
        fake.exists = true;
        fake.unlocked = true;
      }
      return Promise.resolve(fake.results.restore);
    },
    erase: (auth: EraseAuth) => {
      calls.push(`erase:${auth}`);
      if (fake.results.erase === 'erased') {
        fake.exists = false;
        fake.unlocked = false;
      }
      return Promise.resolve(fake.results.erase);
    },
  };
  return fake;
}
