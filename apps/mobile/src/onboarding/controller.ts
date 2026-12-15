import type { InstallMode, SeedHandle } from '../../modules/signer';
import { createStore, type Store } from '../store/store';
import type { Vault } from '../vault/vault';

/** The animation reads as work being done, so it never flashes by. */
export const makingKeysMinMs = 600;

export type OnboardingStep =
  | 'welcome'
  | 'import-choice'
  | 'making'
  | 'backup-choice'
  | 'working'
  | 'no-lock'
  | 'biometrics'
  | 'file-offer'
  | 'duress'
  | 'done'
  | 'failed';

export type FailureCode = 'keys' | 'memory' | 'upload' | 'no-file' | 'unreadable';

export interface OnboardingState {
  step: OnboardingStep;
  failure: FailureCode | null;
  duressFailed: boolean;
}

/** What the persona records once the wallet is open: the data is not available before. */
export interface BackupOutcome {
  phrase: 'none' | 'checked' | 'imported';
  fileAtMs: number | null;
  /** A second PIN was set during setup, so the persona can remember to offer it after a restore. */
  duressSet: boolean;
  /** The wallet came from its words or a backup file, so the recovery review is due. */
  restored: boolean;
}

export interface OnboardingDeps {
  vault: Vault;
  sleep: (ms: number) => Promise<void>;
  nowMs: () => number;
}

export interface Onboarding {
  state: Store<OnboardingState>;
  outcome(): BackupOutcome;
  /** True once the native side holds the keys; the seed handle may still be open until then. */
  provisioned(): boolean;
  begin(entry: 'welcome' | 'restore'): void;
  /** `guardian` restores this phone as the guardian of a vault, from its words or its file. */
  chooseImport(mode?: InstallMode): void;
  /** `guardian` makes this phone watch one vault instead of holding a wallet. */
  create(mode?: InstallMode): Promise<void>;
  continueWith(choice: 'phrase' | 'file'): Promise<void>;
  skipBackup(): Promise<void>;
  /** Drops the unsaved seed and returns to the welcome screen. */
  discard(): Promise<void>;
  importPhrase(): Promise<void>;
  restoreFile(): Promise<void>;
  /** Repeats whichever step failed. */
  retry(): Promise<void>;
  skipFailure(): void;
  acknowledgeNoLock(): void;
  turnOnBiometrics(): Promise<void>;
  skipBiometrics(): Promise<void>;
  acceptFileOffer(): Promise<void>;
  declineFileOffer(): void;
  setDuress(): Promise<void>;
  skipDuress(): void;
}

type Source = 'created' | 'imported' | 'restored';
type Retry = 'provision' | 'file' | 'restore';

export function createOnboarding({ vault, sleep, nowMs }: OnboardingDeps): Onboarding {
  const state = createStore<OnboardingState>({
    step: 'welcome',
    failure: null,
    duressFailed: false,
  });
  let seed: SeedHandle | null = null;
  let mode: InstallMode = 'wallet';
  let source: Source = 'created';
  let phrase: BackupOutcome['phrase'] = 'none';
  let fileAtMs: number | null = null;
  let duressSet = false;
  let wantsFile = false;
  let wantsPhrase = false;
  let isProvisioned = false;
  let hasPresenceKeys = true;
  let retrying: Retry | null = null;
  let afterFailure: OnboardingStep = 'duress';

  const go = (step: OnboardingStep): void => {
    state.set((current) => ({ ...current, step, failure: null }));
  };
  const fail = (failure: FailureCode, again: Retry | null, skipTo: OnboardingStep): void => {
    retrying = again;
    afterFailure = skipTo;
    state.set((current) => ({ ...current, step: 'failed', failure }));
  };

  async function provision(): Promise<void> {
    if (seed === null) {
      fail('keys', null, 'welcome');
      return;
    }
    go('working');
    const result = await vault.provision(seed, mode);
    if (result.status === 'cancelled') {
      go(source === 'created' ? 'backup-choice' : 'import-choice');
      return;
    }
    if (result.status === 'failed') {
      fail(result.reason === 'memory' ? 'memory' : 'keys', 'provision', 'welcome');
      return;
    }
    isProvisioned = true;
    hasPresenceKeys = result.presenceKeys;
    await finishBackupChoice();
  }

  // Provisioning keeps the seed until here, so the phrase is shown only after the PIN is set
  // and a closed reveal can be repeated without making the keys twice.
  async function finishBackupChoice(): Promise<void> {
    if (wantsPhrase) {
      go('working');
      if (!(await revealAndCheck())) {
        go('backup-choice');
        return;
      }
      phrase = 'checked';
    }
    if (seed !== null) await vault.discardSeed(seed);
    seed = null;
    go(hasPresenceKeys ? nextAfterLock() : 'no-lock');
  }

  function nextAfterLock(): OnboardingStep {
    return vault.capabilities().biometrics === 'enrolled' ? 'biometrics' : afterBiometrics();
  }

  // Where the flow goes once biometrics are settled. A backup chosen earlier is made now,
  // because a sealed backup needs the open wallet.
  function afterBiometrics(): OnboardingStep {
    if (wantsFile) return 'working';
    return source === 'imported' ? 'file-offer' : 'duress';
  }

  async function advanceAfterBiometrics(): Promise<void> {
    const next = afterBiometrics();
    if (next === 'working') {
      wantsFile = false;
      await makeFileBackup();
    } else {
      go(next);
    }
  }

  async function makeFileBackup(): Promise<void> {
    go('working');
    const sealed = await vault.sealBackup();
    if (sealed.status === 'cancelled') {
      go('file-offer');
      return;
    }
    if (sealed.status === 'failed') {
      fail(sealed.reason === 'memory' ? 'memory' : 'upload', 'file', 'duress');
      return;
    }
    const exported = await vault.exportBackup();
    if (exported === 'cancelled') {
      go('file-offer');
      return;
    }
    if (exported === 'failed') {
      fail('upload', 'file', 'duress');
      return;
    }
    fileAtMs = nowMs();
    go('duress');
  }

  async function revealAndCheck(): Promise<boolean> {
    if (seed === null) return false;
    for (;;) {
      if ((await vault.revealSeed(seed)) !== 'done') return false;
      const checked = await vault.checkSeed(seed);
      if (checked === 'passed') return true;
      if (checked === 'dismissed') return false;
      // Too many wrong taps: the words are shown again, as on the check screen's own rule.
    }
  }

  return {
    state,
    outcome: () => ({ phrase, fileAtMs, duressSet, restored: source !== 'created' }),
    provisioned: () => isProvisioned,
    begin(entry) {
      mode = 'wallet';
      go(entry === 'restore' ? 'import-choice' : 'welcome');
    },
    chooseImport(chosen = 'wallet') {
      mode = chosen;
      go('import-choice');
    },
    async create(chosen = 'wallet') {
      mode = chosen;
      go('making');
      try {
        seed = await vault.generateSeed(12);
        await sleep(makingKeysMinMs);
      } catch {
        fail('keys', null, 'welcome');
        return;
      }
      source = 'created';
      go('backup-choice');
    },
    async continueWith(choice) {
      wantsPhrase = choice === 'phrase';
      wantsFile = choice === 'file';
      await (isProvisioned ? finishBackupChoice() : provision());
    },
    skipBackup() {
      wantsPhrase = false;
      wantsFile = false;
      return isProvisioned ? finishBackupChoice() : provision();
    },
    async discard() {
      if (seed !== null) await vault.discardSeed(seed);
      seed = null;
      mode = 'wallet';
      phrase = 'none';
      wantsFile = false;
      wantsPhrase = false;
      go('welcome');
    },
    async importPhrase() {
      const picked = await vault.pickSeed();
      if (picked.status === 'cancelled') {
        go('import-choice');
        return;
      }
      seed = picked.handle;
      source = 'imported';
      phrase = 'imported';
      wantsPhrase = false;
      await provision();
    },
    async restoreFile() {
      retrying = 'restore';
      const result = await vault.restoreBackup(mode);
      if (result.status === 'cancelled') {
        go('import-choice');
        return;
      }
      if (result.status === 'failed') {
        const failure: FailureCode =
          result.reason === 'no_file'
            ? 'no-file'
            : result.reason === 'unreadable'
              ? 'unreadable'
              : result.reason === 'memory'
                ? 'memory'
                : 'keys';
        fail(failure, 'restore', 'import-choice');
        return;
      }
      source = 'restored';
      fileAtMs = nowMs();
      go(vault.capabilities().biometrics === 'enrolled' ? 'biometrics' : 'duress');
    },
    retry() {
      switch (retrying) {
        case 'provision':
          return provision();
        case 'file':
          return makeFileBackup();
        case 'restore':
          return this.restoreFile();
        case null:
          return Promise.resolve();
      }
    },
    skipFailure() {
      go(afterFailure);
    },
    acknowledgeNoLock() {
      go(nextAfterLock());
    },
    async turnOnBiometrics() {
      // A refusal or a closed prompt is not an error here: the PIN always works.
      await vault.enrolBiometrics();
      await advanceAfterBiometrics();
    },
    skipBiometrics() {
      return advanceAfterBiometrics();
    },
    acceptFileOffer() {
      return makeFileBackup();
    },
    declineFileOffer() {
      go('duress');
    },
    async setDuress() {
      const result = await vault.setSecondPassword();
      state.set((current) => ({ ...current, duressFailed: result === 'failed' }));
      if (result === 'set') {
        duressSet = true;
        go('done');
      }
    },
    skipDuress() {
      go('done');
    },
  };
}
