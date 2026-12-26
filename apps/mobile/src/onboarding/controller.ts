import type { SecretOutcome, SeedHandle } from '../../modules/signer';
import type { FailureCode } from '../copy/onboarding';
import { createStore, type Store } from '../store/store';
import type { Vault } from '../vault/vault';

export type { FailureCode };

/** The animation reads as work being done, so it never flashes by. */
export const makingKeysMinMs = 1500;
/** How long "Done" shows before the password step, as in the kit. */
export const makingDoneMs = 1000;
/** How long "Turned on" shows before the next step. */
export const biometricsDoneMs = 700;

export type OnboardingStep =
  | 'welcome'
  | 'source'
  | 'phrase'
  | 'file'
  | 'no-lock'
  | 'making'
  | 'password'
  | 'securing'
  | 'biometrics'
  | 'backup'
  | 'words'
  | 'file-backup'
  | 'done'
  | 'failed';

/** What the password step shows under the field after the native field answered. */
export type PasswordProblem = 'failed' | null;

export interface OnboardingState {
  step: OnboardingStep;
  failure: FailureCode | null;
  /** The second half of the keys or the file: a native window is open and nothing else is allowed. */
  busy: 'phrase' | 'file' | 'words' | 'file-backup' | null;
  passwordProblem: PasswordProblem;
  /** Bumps on each refusal so the field shakes again for the same kind of problem. */
  problemCount: number;
  biometrics: 'idle' | 'on' | 'denied' | 'failed';
  /** The keys are made and the screen says so before it moves on. */
  makingDone: boolean;
  /** Whether the first reveal of the words ended without a passed check. */
  wordsUnchecked: boolean;
  fileResult: 'none' | 'saved' | 'failed';
  /** The way back from the screen asking for a screen lock: what the person was about to do. */
  lockFor: 'create' | 'import' | null;
  /** "Leave this?" or "Stop setting up?" is showing. */
  leaving: 'stop' | 'leave' | 'later' | null;
}

/** What the persona records once the wallet is open: the data is not available before. */
export interface BackupOutcome {
  phrase: 'none' | 'checked' | 'imported';
  fileAtMs: number | null;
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
  goTo(step: 'welcome' | 'source' | 'file' | 'password'): void;
  /** The making or securing screen waited thirty seconds without an answer. */
  timeOut(): void;
  /** The one action the failed screen offers, which depends on what failed. */
  failureAction(): Promise<void>;
  create(): Promise<void>;
  /** Whether the phone has a screen lock now, after the screen that asks for one. */
  hasScreenLock(): boolean;
  /** The screen lock is set: setup carries on from where it was waiting. */
  continueAfterLock(): Promise<void>;
  chooseSource(choice: 'phrase' | 'file'): void;
  /** Opens the native word picker, then carries on to the password. */
  enterPhrase(): Promise<void>;
  restoreFile(): Promise<void>;
  /** The native password field answered: it has taken the password and its repeat, or it did not. */
  passwordResult(result: SecretOutcome): Promise<void>;
  turnOnBiometrics(): Promise<void>;
  skipBiometrics(): void;
  chooseBackup(choice: 'phrase' | 'file'): Promise<void>;
  /** The backup password is staged natively: seals the file with it and hands it to the system's save screen. */
  saveBackupFile(): Promise<void>;
  /** The "Do it later" dialog: asks first, then moves on with no backup. */
  askLater(): void;
  confirmLater(): void;
  cancelLeaving(): void;
  /** Back or the close control: the right dialog for how far setup has got. */
  requestLeave(): void;
  confirmLeave(): Promise<void>;
  /** Repeats whichever step failed. */
  retry(): Promise<void>;
  skipFailure(): void;
  /** Drops the unsaved seed and returns to the welcome screen. */
  discard(): Promise<void>;
}

type Source = 'created' | 'imported' | 'restored';
type Retry = 'create' | 'provision' | 'restore';

const initial: OnboardingState = {
  step: 'welcome',
  failure: null,
  busy: null,
  passwordProblem: null,
  problemCount: 0,
  biometrics: 'idle',
  makingDone: false,
  wordsUnchecked: false,
  fileResult: 'none',
  lockFor: null,
  leaving: null,
};

export function createOnboarding({ vault, sleep, nowMs }: OnboardingDeps): Onboarding {
  const state = createStore<OnboardingState>(initial);
  let seed: SeedHandle | null = null;
  let source: Source = 'created';
  let phrase: BackupOutcome['phrase'] = 'none';
  let fileAtMs: number | null = null;
  let isProvisioned = false;
  let retrying: Retry | null = null;
  let afterFailure: OnboardingStep = 'welcome';

  const patch = (change: Partial<OnboardingState>): void => {
    state.set((current) => ({ ...current, ...change }));
  };
  const go = (step: OnboardingStep): void => {
    patch({ step, failure: null, leaving: null });
  };
  const fail = (failure: FailureCode, again: Retry | null, skipTo: OnboardingStep): void => {
    retrying = again;
    afterFailure = skipTo;
    patch({ step: 'failed', failure, busy: null });
  };

  async function discardSeed(): Promise<void> {
    if (seed !== null) await vault.discardSeed(seed);
    seed = null;
  }

  // Where setup goes once the wallet is open and biometrics are settled: a new wallet is offered a
  // backup, a restored one already has its way back.
  const afterSecuring = (): OnboardingStep => {
    if (vault.capabilities().biometrics === 'enrolled') return 'biometrics';
    return afterBiometrics();
  };
  const afterBiometrics = (): OnboardingStep => (source === 'created' ? 'backup' : 'done');

  async function provision(): Promise<void> {
    if (seed === null) {
      fail('keys', null, 'welcome');
      return;
    }
    go('securing');
    const result = await vault.provision(seed);
    if (result.status === 'cancelled') {
      go('password');
      return;
    }
    if (result.status === 'failed') {
      fail(result.reason === 'memory' ? 'memory' : 'keys', 'provision', 'welcome');
      return;
    }
    isProvisioned = true;
    // A new wallet keeps its seed until the words are shown; an imported one is not needed again.
    if (source !== 'created') await discardSeed();
    go(afterSecuring());
  }

  async function startKeys(from: 'create' | 'import'): Promise<void> {
    if (!vault.capabilities().screenLock) {
      patch({ step: 'no-lock', lockFor: from });
      return;
    }
    go('making');
    if (from === 'create') {
      try {
        seed = await vault.generateSeed(12);
        await sleep(makingKeysMinMs);
      } catch {
        fail('keys', 'create', 'welcome');
        return;
      }
      source = 'created';
    } else {
      await sleep(makingKeysMinMs);
    }
    patch({ makingDone: true });
    await sleep(makingDoneMs);
    patch({ makingDone: false });
    go('password');
  }

  async function revealAndCheck(): Promise<boolean> {
    if (seed === null) return false;
    for (;;) {
      if ((await vault.revealSeed(seed)) !== 'done') return false;
      const checked = await vault.checkSeed(seed);
      if (checked === 'passed') return true;
      if (checked === 'dismissed') return false;
      // Too many wrong taps: the words are shown again.
    }
  }

  async function finishDone(): Promise<void> {
    await discardSeed();
    go('done');
  }

  return {
    state,
    outcome: () => ({ phrase, fileAtMs, restored: source !== 'created' }),
    provisioned: () => isProvisioned,
    begin(entry) {
      go(entry === 'restore' ? 'source' : 'welcome');
    },
    goTo(step) {
      go(step);
    },
    async create() {
      await startKeys('create');
    },
    hasScreenLock: () => vault.capabilities().screenLock,
    async continueAfterLock() {
      const from = state.get().lockFor;
      patch({ lockFor: null });
      await startKeys(from ?? 'create');
    },
    chooseSource(choice) {
      go(choice === 'phrase' ? 'phrase' : 'file');
    },
    async enterPhrase() {
      patch({ busy: 'phrase' });
      try {
        const picked = await vault.importPhrase();
        // An invalid phrase is explained by the field itself, which keeps what was typed.
        if (picked.status !== 'imported') return;
        seed = picked.handle;
        source = 'imported';
        phrase = 'imported';
      } finally {
        patch({ busy: null });
      }
      await startKeys('import');
    },
    async restoreFile() {
      retrying = 'restore';
      patch({ busy: 'file' });
      let result;
      try {
        result = await vault.restoreBackup();
      } finally {
        patch({ busy: null });
      }
      if (result.status === 'cancelled') return;
      if (result.status === 'failed') {
        const failure: FailureCode =
          result.reason === 'no_file'
            ? 'no-file'
            : result.reason === 'unreadable'
              ? 'unreadable'
              : result.reason === 'memory'
                ? 'memory'
                : 'keys';
        fail(failure, 'restore', 'source');
        return;
      }
      source = 'restored';
      fileAtMs = nowMs();
      isProvisioned = true;
      go(afterSecuring());
    },
    async passwordResult(result) {
      const { outcome } = result;
      if (outcome === 'done') {
        patch({ passwordProblem: null });
        await provision();
        return;
      }
      // A refused or different pair is worded by the field itself; only a failure to save is said here.
      if (outcome === 'weak' || outcome === 'different_required' || outcome === 'mismatch') return;
      state.set((current) => ({
        ...current,
        passwordProblem: 'failed',
        problemCount: current.problemCount + 1,
      }));
    },
    async turnOnBiometrics() {
      let result: Awaited<ReturnType<typeof vault.enrolBiometrics>>;
      try {
        result = await vault.enrolBiometrics();
      } catch {
        patch({ biometrics: 'failed' });
        return;
      }
      if (result === 'enrolled') {
        patch({ biometrics: 'on' });
        await sleep(biometricsDoneMs);
        patch({ biometrics: 'idle' });
        go(afterBiometrics());
        return;
      }
      // A closed prompt is not an error; a refusal says so in words, and the password always works.
      if (result === 'cancelled') return;
      patch({ biometrics: 'denied' });
    },
    skipBiometrics() {
      patch({ biometrics: 'idle' });
      go(afterBiometrics());
    },
    async chooseBackup(choice) {
      if (choice === 'phrase') {
        go('words');
        patch({ busy: 'words', wordsUnchecked: false });
        let passed: boolean;
        try {
          passed = await revealAndCheck();
        } finally {
          patch({ busy: null });
        }
        if (!passed) {
          patch({ step: 'backup', wordsUnchecked: true });
          return;
        }
        phrase = 'checked';
        await finishDone();
        return;
      }
      patch({ step: 'file-backup', fileResult: 'none' });
    },
    async saveBackupFile() {
      patch({ busy: 'file-backup', fileResult: 'none' });
      try {
        const sealed = await vault.sealBackup();
        if (sealed.status === 'cancelled') return;
        if (sealed.status === 'failed') {
          patch({ fileResult: 'failed' });
          return;
        }
        const exported = await vault.exportBackup();
        if (exported === 'cancelled') return;
        if (exported === 'failed') {
          patch({ fileResult: 'failed' });
          return;
        }
        fileAtMs = nowMs();
        patch({ fileResult: 'saved' });
      } finally {
        patch({ busy: null });
      }
      await sleep(biometricsDoneMs);
      await finishDone();
    },
    askLater() {
      patch({ leaving: 'later' });
    },
    confirmLater() {
      void finishDone();
    },
    cancelLeaving() {
      patch({ leaving: null });
    },
    requestLeave() {
      patch({ leaving: isProvisioned ? 'leave' : 'stop' });
    },
    async confirmLeave() {
      const kind = state.get().leaving;
      patch({ leaving: null });
      if (kind === 'stop') {
        await this.discard();
        return;
      }
      await finishDone();
    },
    retry() {
      switch (retrying) {
        case 'create':
          return startKeys('create');
        case 'provision':
          return provision();
        case 'restore':
          return this.restoreFile();
        case null:
          return Promise.resolve();
      }
    },
    skipFailure() {
      go(afterFailure);
    },
    timeOut() {
      if (state.get().step === 'securing') fail('keys', 'provision', 'welcome');
      else fail('keys', 'create', 'welcome');
    },
    async failureAction() {
      switch (state.get().failure) {
        case 'keys':
        case 'memory':
          await this.retry();
          return;
        case 'upload':
          this.skipFailure();
          return;
        case 'no-file':
        case 'unreadable':
        case null:
          go('file');
      }
    },
    async discard() {
      await discardSeed();
      phrase = 'none';
      source = 'created';
      patch({ ...initial });
    },
  };
}
