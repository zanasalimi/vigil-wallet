import type {
  BackupExportResult,
  BackupSealResult,
  BiometricEnrolResult,
  ChangePasswordResult,
  EraseAuth,
  EraseResult,
  InstallMode,
  PairedState,
  PairFramesResult,
  PairForgetResult,
  PairRecoverResult,
  RecoveredGuardianVault,
  RecoveredVault,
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
  mode?: InstallMode;
  paired?: PairedState;
  /** What the handover frame request answers; it fails as unavailable when absent. */
  move?: PairFramesResult;
  /** What the signer answers when asked to pin a recovered vault. */
  recover?: PairRecoverResult;
  /** What the signer answers when asked to pin a vault on a restored guardian. */
  recoverGuardian?: PairRecoverResult;
  /** What the signer answers when asked to forget a vault. */
  forget?: PairForgetResult;
  integrity?: DeviceIntegrity;
}

export type FakeVault = Vault & {
  /** Every call, in order, with the name only: nothing a call returned or was given. */
  calls: string[];
  /** What `pairRecover` was asked, since the screens must send reads and an account index but never an owner. */
  recovered: { chainId: string; account: number; vault: RecoveredVault }[];
  /** What `pairRecoverGuardian` was asked: reads and the other key, never this phone's own address. */
  recoveredGuardian: { chainId: string; vault: RecoveredGuardianVault }[];
  /** The vaults `pairForget` was asked about, as chain id and Safe. */
  forgotten: { chainId: string; safe: string }[];
  /** The install mode each file restore asked for. */
  restoredAs: InstallMode[];
  sealed: string[];
  /** Tokens of the writes that were accepted, in order. */
  sealedTokens: string[];
  unlocked: boolean;
  exists: boolean;
  lockout: number;
  /** True after a restart or 72 hours: the lock screen then shows the field and no biometric prompt. */
  passwordNeeded: boolean;
  results: {
    unlock: UnlockResult;
    provision: ProvisionResult;
    reveal: RevealResult;
    check: SeedCheckResult;
    pick: PickSeedResult;
    duress: SecondPasswordResult;
    removeSecond: SecondPasswordResult;
    sealBackup: BackupSealResult;
    exportBackup: BackupExportResult;
    restore: RestoreResult;
    erase: EraseResult;
    enrol: BiometricEnrolResult;
    changePassword: ChangePasswordResult;
    phrase: RecoveryPhraseResult;
  };
};

const handle = 'seed-1' as SeedHandle;

/** A native signer stand-in that records the order of calls and answers with set outcomes. */
export function fakeVault(options: FakeVaultOptions = {}): FakeVault {
  const stores = options.stores ?? { A: '', B: '' };
  const slot = options.slot ?? 'A';
  const calls: string[] = [];
  const recovered: FakeVault['recovered'] = [];
  const recoveredGuardian: FakeVault['recoveredGuardian'] = [];
  const forgotten: FakeVault['forgotten'] = [];
  const restoredAs: FakeVault['restoredAs'] = [];
  let opens = 0;
  let token = '';
  const fake: FakeVault = {
    calls,
    recovered,
    recoveredGuardian,
    forgotten,
    restoredAs,
    sealed: [],
    sealedTokens: [],
    unlocked: false,
    exists: options.exists ?? true,
    lockout: 0,
    passwordNeeded: false,
    results: {
      unlock: { status: 'unlocked', mustSetPassword: false },
      provision: { status: 'provisioned', presenceKeys: true },
      reveal: 'done',
      check: 'passed',
      pick: { status: 'imported', handle },
      duress: 'set',
      removeSecond: 'removed',
      sealBackup: { status: 'sealed' },
      exportBackup: 'exported',
      restore: { status: 'restored' },
      erase: 'erased',
      enrol: 'enrolled',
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
      return Promise.resolve();
    },
    changePassword: () => {
      calls.push('changePassword');
      return Promise.resolve(fake.results.changePassword);
    },
    showRecoveryPhrase: () => {
      calls.push('showRecoveryPhrase');
      return Promise.resolve(fake.results.phrase);
    },
    installMode: () => options.mode ?? 'wallet',
    paired: () => options.paired ?? { peer: null, vaults: [] },
    setScreenSecure: (secure) => {
      calls.push(`setScreenSecure:${String(secure)}`);
    },
    pairBegin: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairBeginReplacement: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairFrames: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairAccept: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairCompare: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairPlan: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairJoin: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairRelease: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairReleaseRead: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairReleaseAnswer: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairReleaseAccept: () => Promise.resolve({ status: 'failed', reason: 'not_available' }),
    pairCancel: () => Promise.resolve(),
    pairVerified: () => Promise.resolve({ status: 'ok' }),
    pairMove: () => Promise.resolve(options.move ?? { status: 'failed', reason: 'not_available' }),
    pairReplaced: () => Promise.resolve({ status: 'ok' }),
    pairRecover: (chainId, account, vault) => {
      recovered.push({ chainId, account, vault });
      return Promise.resolve(
        options.recover ?? {
          status: 'pinned',
          vault: {
            chainId,
            safe: vault.safe,
            delay: vault.delay,
            canceller: vault.canceller,
            guardian: vault.guardian,
            owner: '0x1111111111111111111111111111111111111111',
          },
        },
      );
    },
    pairRecoverGuardian: (chainId, vault) => {
      recoveredGuardian.push({ chainId, vault });
      return Promise.resolve(
        options.recoverGuardian ?? {
          status: 'pinned',
          vault: {
            chainId,
            safe: vault.safe,
            delay: vault.delay,
            canceller: vault.canceller,
            guardian: '0x1111111111111111111111111111111111111111',
            owner: vault.owner,
          },
        },
      );
    },
    pairForget: (chainId, safe) => {
      forgotten.push({ chainId, safe });
      return Promise.resolve(options.forget ?? { status: 'forgotten' });
    },
    pairAbandon: () => Promise.resolve({ status: 'ok' }),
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
    restoreBackup: (mode) => {
      calls.push('restoreBackup');
      restoredAs.push(mode);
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
