import { decodeDocument, DocumentError } from '../store/document';
import type { PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import { autoLockDelayMs } from '../wallet/settings';
import type { EraseAuth } from '../../modules/signer';
import type { Vault } from '../vault/vault';
import { stackToSave } from '../nav/stack';
import { shouldLockOnReturn, type ClockReading } from './autoLock';
import { systemUiOpen } from './systemUi';
import { createSessionStores, type SessionStores } from './persistence';

/** What the wallet shows while a password check and the store read are under way, at the least. */
export const unlockFloorMs = 500;

export interface ShellSession {
  persona: SessionStores['persona'];
  settings: SessionStores['settings'];
  flush: SessionStores['flush'];
}

export type ShellPhase =
  | { kind: 'booting' }
  /** `erased` is set when the phone was just wiped: the page that says so comes before setup. */
  | { kind: 'onboarding'; entry: 'welcome' | 'restore'; erased?: boolean }
  | { kind: 'locked' }
  | { kind: 'unlocking' }
  | { kind: 'unlocked'; session: ShellSession }
  /** Opened with a secret that may no longer be set, such as an old PIN: the password step comes first. */
  | { kind: 'migrating' }
  /** This build has no native signer, so nothing can be opened or created. */
  | { kind: 'unavailable' }
  /** The sealed store opened but its contents were not valid. */
  | { kind: 'unreadable' };

export type AppActivity = 'active' | 'inactive' | 'background';

/** The slice of the WalletConnect manager the lock flow needs. */
export interface WalletConnectHooks {
  /** Starts the client for the persona that just unlocked. Never blocks the unlock. */
  start(session: ShellSession): Promise<void>;
  flush(): Promise<void>;
  stop(): Promise<void>;
}

export interface ShellDeps {
  vault: Vault;
  clock: () => ClockReading;
  sleep: (ms: number) => Promise<void>;
  walletConnect: WalletConnectHooks | null;
  onSaveError: (error: unknown) => void;
  /** The screens open right now, written to the persona's own store when the wallet locks. */
  stack?: () => readonly string[];
}

/** The phone would not erase by the path asked for, so nothing was erased. */
export class EraseRefusedError extends Error {
  constructor() {
    super('erase refused');
    this.name = 'EraseRefusedError';
  }
}

export interface Shell {
  phase: Store<ShellPhase>;
  start(): void;
  /** Biometric unlock: the system prompt, then the persona store. A password goes through `opened`. */
  unlock(): Promise<void>;
  /**
   * True once for each time the wallet is locked or the app starts. The lock screen opens the
   * biometric prompt by itself only when this says so, so a screen that is built again, or a
   * prompt that was dismissed, never brings the prompt back. A tap on the button always can.
   */
  claimAutoUnlock(): boolean;
  /**
   * False while the app is in the background. Auto-lock can lock the wallet as the app leaves, and
   * the lock screen is built then; a system prompt opened from the background never reaches the
   * person and can leave the unlock waiting on it for good, so the prompt waits for the return.
   */
  foreground: Store<boolean>;
  /** The native password field opened the wallet; `mustSetPassword` sends the person to the password step first. */
  opened(mustSetPassword: boolean): Promise<void>;
  /** The password step is done: loads the persona store. */
  finishMigration(): Promise<void>;
  /** Called when onboarding or a restore has provisioned the wallet. */
  finishSetup(initial?: (persona: PersonaData) => PersonaData): Promise<void>;
  appState(next: AppActivity): Promise<void>;
  lock(): Promise<void>;
  erase(auth: EraseAuth, then: 'welcome' | 'restore'): Promise<void>;
}

export function createShell(deps: ShellDeps): Shell {
  const { vault } = deps;
  const phase = createStore<ShellPhase>({ kind: 'booting' });
  const foreground = createStore(true);
  let stores: SessionStores | null = null;
  let leftAt: ClockReading | null = null;
  let systemTrip = false;
  // Kept apart: a biometric prompt that never answers must not hold back a typed password.
  let promptOpen = false;
  let passwordOpening = false;
  let opening = false;
  let autoUnlockSpent = false;
  // Setup learned things (a passed phrase check) but the native session locked before the store
  // opened, for example while the user was in system settings. They belong to the persona that
  // setup just created, so they wait for the next unlock instead of being dropped.
  let pendingSetup: ((persona: PersonaData) => PersonaData) | null = null;

  async function loadSession(): Promise<ShellPhase> {
    try {
      const opened = await vault.openStore();
      const document = decodeDocument(opened.document);
      const current = createSessionStores(
        document,
        (encoded) => vault.sealStore(opened.token, encoded),
        deps.onSaveError,
      );
      stores = current;
      if (pendingSetup !== null) {
        current.persona.set(pendingSetup);
        pendingSetup = null;
      }
      const session: ShellSession = {
        persona: current.persona,
        settings: current.settings,
        flush: () => current.flush(),
      };
      // The wallet opens whether or not the relay is reachable; pairing reports it when used.
      void deps.walletConnect?.start(session).catch(() => undefined);
      return { kind: 'unlocked', session };
    } catch (error) {
      // An open native session with nothing readable in it is closed again, not left open.
      await vault.lock();
      return { kind: error instanceof DocumentError ? 'unreadable' : 'unavailable' };
    }
  }

  // The same floor for every password, so how long the store took to read says nothing.
  async function floor(began: number): Promise<void> {
    const spent = deps.clock().monotonicMs - began;
    if (spent < unlockFloorMs) await deps.sleep(unlockFloorMs - spent);
  }

  async function open(mustSetPassword: boolean): Promise<void> {
    // The prompt and the password field can both answer for one unlock; the session loads once.
    if (opening) return;
    opening = true;
    try {
      const began = deps.clock().monotonicMs;
      if (mustSetPassword) {
        await floor(began);
        phase.set({ kind: 'migrating' });
        return;
      }
      phase.set({ kind: 'unlocking' });
      const next = await loadSession();
      await floor(began);
      phase.set(next);
    } finally {
      opening = false;
    }
  }

  async function teardown(flush: boolean): Promise<void> {
    const current = stores;
    stores = null;
    leftAt = null;
    // The client saves its own records while it stops, so the store is flushed after it.
    await deps.walletConnect?.stop();
    if (current !== null) {
      if (flush) await current.flush();
      current.dispose();
    }
  }

  async function lock(): Promise<void> {
    if (phase.get().kind !== 'unlocked') return;
    // The same write for either persona, so the saved stack says nothing about which one locked.
    const open = phase.get();
    if (open.kind === 'unlocked') {
      const routes = stackToSave(deps.stack?.() ?? []);
      open.session.persona.set((persona) => ({ ...persona, stack: routes }));
    }
    // The phase changes only after teardown so no screen reads state that is being dropped.
    await teardown(true);
    await vault.lock();
    autoUnlockSpent = false;
    phase.set({ kind: 'locked' });
  }

  return {
    phase,
    foreground,
    start() {
      autoUnlockSpent = false;
      try {
        if (!vault.walletExists()) {
          phase.set({ kind: 'onboarding', entry: 'welcome' });
        } else if (vault.isUnlocked()) {
          phase.set({ kind: 'unlocking' });
          void loadSession().then((next) => {
            phase.set(next);
          });
        } else {
          phase.set({ kind: 'locked' });
        }
      } catch {
        phase.set({ kind: 'unavailable' });
      }
    },
    claimAutoUnlock() {
      if (autoUnlockSpent || !foreground.get()) return false;
      autoUnlockSpent = true;
      return true;
    },
    async unlock() {
      if (promptOpen) return;
      promptOpen = true;
      try {
        const result = await vault.unlock();
        if (result.status === 'cancelled') return;
        // The password may have opened the wallet while this prompt was still up.
        const now = phase.get().kind;
        if (now !== 'locked') {
          // With no wallet screen left to use it, the session the prompt opened is closed again.
          if (now !== 'unlocked' && now !== 'unlocking' && now !== 'migrating') await vault.lock();
          return;
        }
        await open(result.mustSetPassword);
      } finally {
        promptOpen = false;
      }
    },
    async opened(mustSetPassword) {
      if (passwordOpening) return;
      passwordOpening = true;
      try {
        await open(mustSetPassword);
      } finally {
        passwordOpening = false;
      }
    },
    async finishMigration() {
      phase.set({ kind: 'unlocking' });
      const began = deps.clock().monotonicMs;
      const next = await loadSession();
      await floor(began);
      phase.set(next);
    },
    async finishSetup(initial) {
      if (vault.isUnlocked()) {
        pendingSetup = initial ?? null;
        phase.set({ kind: 'unlocking' });
        const next = await loadSession();
        phase.set(next);
      } else {
        pendingSetup = initial ?? null;
        phase.set({ kind: 'locked' });
      }
    },
    async appState(next) {
      if (next !== 'inactive') foreground.set(next === 'active');
      const current = phase.get();
      if (current.kind !== 'unlocked') return;
      if (next === 'background') {
        leftAt = deps.clock();
        systemTrip = systemUiOpen();
        await current.session.flush();
        await deps.walletConnect?.flush();
        if (!systemTrip && autoLockDelayMs(current.session.settings.get().autoLock) === 0)
          await lock();
      } else if (next === 'active' && leftAt !== null) {
        const delay = autoLockDelayMs(current.session.settings.get().autoLock);
        const mark = leftAt;
        leftAt = null;
        // A trip to the camera, a picker or the system browser was asked for, so it does not count.
        if (systemTrip) {
          systemTrip = false;
          return;
        }
        if (shouldLockOnReturn(mark, deps.clock(), delay)) await lock();
      }
    },
    lock,
    async erase(auth, then) {
      const result = await vault.erase(auth);
      if (result === 'refused') throw new EraseRefusedError();
      if (result !== 'erased') return;
      await teardown(false);
      pendingSetup = null;
      phase.set({ kind: 'onboarding', entry: then, erased: true });
    },
  };
}
