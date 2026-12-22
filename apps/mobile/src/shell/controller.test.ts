import { fakeVault, type FakeVault } from '../../test/fakes/vault';
import { encodeDocument } from '../store/document';
import { emptyPersona } from '../store/persona';
import { defaultSettings } from '../wallet/settings';
import * as systemUi from './systemUi';
import {
  createShell,
  EraseRefusedError,
  unlockFloorMs,
  type Shell,
  type ShellPhase,
} from './controller';

const minute = 60_000;
const document = encodeDocument({
  persona: { ...emptyPersona, historyNoteSeen: true },
  settings: defaultSettings,
});

function harness(vault: FakeVault = fakeVault({ stores: { A: document, B: document } })) {
  const time = { wall: 1_000_000, mono: 5_000 };
  const log: string[] = [];
  const walletConnect = {
    start: jest.fn<Promise<void>, [unknown]>(() => {
      log.push('wc.start');
      return Promise.resolve();
    }),
    flush: jest.fn(() => {
      log.push('wc.flush');
      return Promise.resolve();
    }),
    stop: jest.fn(() => {
      log.push('wc.stop');
      return Promise.resolve();
    }),
  };
  const sleeps: number[] = [];
  const shell = createShell({
    vault,
    clock: () => ({ wallMs: time.wall, monotonicMs: time.mono }),
    sleep: (ms) => {
      sleeps.push(ms);
      time.wall += ms;
      time.mono += ms;
      return Promise.resolve();
    },
    walletConnect,
    onSaveError: jest.fn(),
  });
  const phases: string[] = [];
  shell.phase.subscribe(() => phases.push(shell.phase.get().kind));
  return { shell, vault, time, walletConnect, sleeps, phases, log };
}

const kind = (shell: Shell): ShellPhase['kind'] => shell.phase.get().kind;

describe('app shell', () => {
  it('starts in onboarding when no wallet exists', () => {
    const { shell } = harness(fakeVault({ exists: false }));
    shell.start();
    expect(shell.phase.get()).toEqual({ kind: 'onboarding', entry: 'welcome' });
  });

  it('starts locked when a wallet exists', () => {
    const { shell } = harness();
    shell.start();
    expect(kind(shell)).toBe('locked');
  });

  it('reports an unavailable signer instead of pretending', () => {
    const vault = fakeVault();
    vault.walletExists = () => {
      throw new Error('no module');
    };
    const { shell } = harness(vault);
    shell.start();
    expect(kind(shell)).toBe('unavailable');
  });

  it('loads the persona store on unlock and exposes it', async () => {
    const { shell } = harness();
    shell.start();
    await shell.unlock();
    const phase = shell.phase.get();
    expect(phase.kind).toBe('unlocked');
    if (phase.kind === 'unlocked') {
      expect(phase.session.persona.get().historyNoteSeen).toBe(true);
    }
  });

  it('returns to locked when the native pad is dismissed', async () => {
    const { shell, vault } = harness();
    vault.results.unlock = { status: 'cancelled' };
    shell.start();
    await shell.unlock();
    expect(kind(shell)).toBe('locked');
  });

  it('closes the wallet again when the stored data cannot be read', async () => {
    const vault = fakeVault({ stores: { A: btoa('garbage'), B: btoa('garbage') } });
    const { shell } = harness(vault);
    shell.start();
    await shell.unlock();
    expect(kind(shell)).toBe('unreadable');
    expect(vault.calls).toContain('lock');
  });

  it('holds the unlocking state for the same minimum time every time', async () => {
    const { shell, sleeps } = harness();
    shell.start();
    await shell.unlock();
    expect(sleeps).toEqual([unlockFloorMs]);
  });

  it('opens the wallet straight after setup, which leaves the session open', async () => {
    const vault = fakeVault({ exists: false, stores: { A: '', B: '' } });
    const { shell } = harness(vault);
    shell.start();
    await vault.provision('seed-1' as never);
    await shell.finishSetup();
    expect(kind(shell)).toBe('unlocked');
  });

  it('applies what setup learned to the new persona before showing it', async () => {
    const vault = fakeVault({ exists: false });
    const { shell } = harness(vault);
    shell.start();
    await vault.provision('seed-1' as never);
    await shell.finishSetup((data) => ({ ...data, receiveBackupSheetSeen: true }));
    const phase = shell.phase.get();
    expect(phase.kind === 'unlocked' && phase.session.persona.get().receiveBackupSheetSeen).toBe(
      true,
    );
  });

  it('asks for the PIN when setup finished but no session is open', async () => {
    const vault = fakeVault();
    const { shell } = harness(vault);
    shell.start();
    await shell.finishSetup();
    expect(kind(shell)).toBe('locked');
  });

  it('keeps what setup learned when the session locked before the store opened', async () => {
    const vault = fakeVault({ exists: false });
    const { shell } = harness(vault);
    shell.start();
    await vault.provision('seed-1' as never);
    await vault.lock();
    await shell.finishSetup((data) => ({ ...data, receiveBackupSheetSeen: true }));
    expect(kind(shell)).toBe('locked');
    await shell.unlock();
    const phase = shell.phase.get();
    expect(phase.kind === 'unlocked' && phase.session.persona.get().receiveBackupSheetSeen).toBe(
      true,
    );
  });

  describe('lock', () => {
    async function unlocked() {
      const parts = harness();
      parts.shell.start();
      await parts.shell.unlock();
      parts.log.length = 0;
      return parts;
    }

    it('flushes, stops WalletConnect, drops the persona and locks the native session', async () => {
      const parts = await unlocked();
      const phase = parts.shell.phase.get();
      if (phase.kind !== 'unlocked') throw new Error('not unlocked');
      phase.session.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
      await parts.shell.lock();
      expect(parts.vault.sealed).toHaveLength(1);
      expect(parts.walletConnect.stop).toHaveBeenCalledTimes(1);
      expect(parts.vault.calls.at(-1)).toBe('lock');
      expect(kind(parts.shell)).toBe('locked');
      // Nothing may be written once locked.
      phase.session.persona.set((data) => ({ ...data, historyNoteSeen: false }));
      await Promise.resolve();
      expect(parts.vault.sealed).toHaveLength(1);
    });

    it('starts WalletConnect for each unlocked session and stops it before the store is dropped', async () => {
      const parts = harness();
      parts.shell.start();
      await parts.shell.unlock();
      const phase = parts.shell.phase.get();
      if (phase.kind !== 'unlocked') throw new Error('not unlocked');
      expect(parts.walletConnect.start).toHaveBeenCalledWith(phase.session);
      // The client writes its records while it stops, so the store must still be writable.
      parts.walletConnect.stop.mockImplementationOnce(() => {
        phase.session.persona.set((data) => ({ ...data, walletConnect: { k: 'v' } }));
        return Promise.resolve();
      });
      await parts.shell.lock();
      expect(parts.vault.sealed).toHaveLength(1);
    });

    it('opens the wallet even if WalletConnect cannot start', async () => {
      const parts = harness();
      parts.walletConnect.start.mockRejectedValueOnce(new Error('relay'));
      parts.shell.start();
      await parts.shell.unlock();
      expect(kind(parts.shell)).toBe('unlocked');
    });

    it('locks on every background when auto-lock is immediate', async () => {
      const parts = await unlocked();
      const phase = parts.shell.phase.get();
      if (phase.kind !== 'unlocked') throw new Error('not unlocked');
      phase.session.settings.set((value) => ({ ...value, autoLock: 'immediately' }));
      await parts.shell.appState('background');
      expect(kind(parts.shell)).toBe('locked');
    });

    it('flushes WalletConnect and the store on background but stays open under the delay', async () => {
      const parts = await unlocked();
      await parts.shell.appState('background');
      expect(parts.walletConnect.flush).toHaveBeenCalledTimes(1);
      parts.time.wall += minute - 1;
      parts.time.mono += minute - 1;
      await parts.shell.appState('active');
      expect(kind(parts.shell)).toBe('unlocked');
    });

    it('locks on return after the delay', async () => {
      const parts = await unlocked();
      await parts.shell.appState('background');
      parts.time.mono += minute;
      await parts.shell.appState('active');
      expect(kind(parts.shell)).toBe('locked');
    });

    it('does not count a trip to system UI toward auto-lock, even past the delay', async () => {
      const parts = await unlocked();
      jest.spyOn(systemUi, 'systemUiOpen').mockReturnValue(true);
      await parts.shell.appState('background');
      parts.time.mono += 10 * minute;
      await parts.shell.appState('active');
      expect(kind(parts.shell)).toBe('unlocked');
      jest.restoreAllMocks();
      await parts.shell.appState('background');
      parts.time.mono += minute;
      await parts.shell.appState('active');
      expect(kind(parts.shell)).toBe('locked');
    });

    it('stays open on an immediate-lock setting when the trip was to system UI', async () => {
      const parts = await unlocked();
      const phase = parts.shell.phase.get();
      if (phase.kind !== 'unlocked') throw new Error('not unlocked');
      phase.session.settings.set((value) => ({ ...value, autoLock: 'immediately' }));
      jest.spyOn(systemUi, 'systemUiOpen').mockReturnValue(true);
      await parts.shell.appState('background');
      expect(kind(parts.shell)).toBe('unlocked');
      jest.restoreAllMocks();
    });

    it('ignores the inactive state, which only means a system dialog or the switcher', async () => {
      const parts = await unlocked();
      await parts.shell.appState('inactive');
      await parts.shell.appState('active');
      expect(kind(parts.shell)).toBe('unlocked');
    });

    it('does nothing when already locked', async () => {
      const parts = harness();
      parts.shell.start();
      await parts.shell.appState('background');
      await parts.shell.appState('active');
      expect(kind(parts.shell)).toBe('locked');
      expect(parts.vault.calls).toEqual([]);
    });
  });

  describe('erase', () => {
    it('goes to the welcome screen after a reset behind the PIN', async () => {
      const parts = harness();
      parts.shell.start();
      await parts.shell.unlock();
      await parts.shell.erase('password', 'welcome');
      expect(parts.vault.calls).toContain('erase:password');
      expect(parts.shell.phase.get()).toEqual({
        kind: 'onboarding',
        entry: 'welcome',
        erased: true,
      });
      expect(parts.walletConnect.stop).toHaveBeenCalled();
    });

    it('goes to restore after "Forgot PIN?" behind the device credential', async () => {
      const parts = harness();
      parts.shell.start();
      await parts.shell.erase('device', 'restore');
      expect(parts.vault.calls).toEqual(['erase:device']);
      expect(parts.shell.phase.get()).toEqual({
        kind: 'onboarding',
        entry: 'restore',
        erased: true,
      });
    });

    it('throws and stays put when the phone refuses the path', async () => {
      const parts = harness();
      parts.vault.results.erase = 'refused';
      parts.shell.start();
      await expect(parts.shell.erase('device', 'restore')).rejects.toBeInstanceOf(
        EraseRefusedError,
      );
      expect(kind(parts.shell)).toBe('locked');
      expect(parts.walletConnect.stop).not.toHaveBeenCalled();
    });

    it('stays put when the user cancels the credential prompt', async () => {
      const parts = harness();
      parts.vault.results.erase = 'cancelled';
      parts.shell.start();
      await parts.shell.erase('device', 'restore');
      expect(kind(parts.shell)).toBe('locked');
    });
  });
});

// The real PIN and the duress PIN must look the same from JavaScript: the same calls in the
// same order, the same screens, the same waiting time. JavaScript never learns the slot.
describe('duress parity', () => {
  const real = encodeDocument({
    persona: { ...emptyPersona, contacts: [{ name: 'Mum', address: '0x01' }] },
    settings: defaultSettings,
  });
  const decoy = encodeDocument({ persona: emptyPersona, settings: defaultSettings });
  const stores = { A: real, B: decoy };

  async function run(slot: 'A' | 'B') {
    const parts = harness(fakeVault({ stores, slot }));
    parts.shell.start();
    await parts.shell.unlock();
    await parts.shell.appState('background');
    parts.time.mono += 2 * minute;
    await parts.shell.appState('active');
    await parts.shell.unlock();
    await parts.shell.lock();
    return parts;
  }

  it('makes the same native calls and shows the same phases', async () => {
    const a = await run('A');
    const b = await run('B');
    expect(b.vault.calls).toEqual(a.vault.calls);
    expect(b.phases).toEqual(a.phases);
    expect(b.log).toEqual(a.log);
  });

  it('waits the same time before showing the wallet', async () => {
    const a = await run('A');
    const b = await run('B');
    expect(b.sleeps).toEqual(a.sleeps);
    expect(b.time.wall).toBe(a.time.wall);
  });

  it('gives the shell no way to tell which slot opened', async () => {
    const parts = harness(fakeVault({ stores, slot: 'B' }));
    parts.shell.start();
    await parts.shell.unlock();
    expect(
      JSON.stringify(parts.shell.phase.get(), (_k, v: unknown) =>
        typeof v === 'function' ? undefined : v,
      ),
    ).not.toMatch(/slot|duress|decoy/i);
  });
});

describe('store writes across a lock', () => {
  it('writes with the token of the open session', async () => {
    const parts = harness();
    parts.shell.start();
    await parts.shell.unlock();
    const phase = parts.shell.phase.get();
    if (phase.kind !== 'unlocked') throw new Error('not unlocked');
    phase.session.persona.set((data) => ({ ...data, historyNoteSeen: false }));
    await phase.session.flush();
    expect(parts.vault.sealedTokens).toEqual(['token-1']);
  });

  it('cannot write into the next persona after a lock and a new unlock', async () => {
    const parts = harness();
    parts.shell.start();
    await parts.shell.unlock();
    await parts.shell.lock();
    // The lock itself saves the screen stack once, before the token dies.
    const afterLock = parts.vault.sealed.length;
    // A delayed write still holding the first session's token, as a late timer would.
    await expect(parts.vault.sealStore('token-1', 'x')).rejects.toThrow();
    await parts.shell.unlock();
    await expect(parts.vault.sealStore('token-1', 'x')).rejects.toThrow();
    expect(parts.vault.sealed).toHaveLength(afterLock);
  });
});

describe('the automatic biometric prompt and the app being away', () => {
  async function lockedWhileAway() {
    const parts = harness();
    parts.shell.start();
    await parts.shell.unlock();
    const phase = parts.shell.phase.get();
    if (phase.kind !== 'unlocked') throw new Error('not unlocked');
    phase.session.settings.set((value) => ({ ...value, autoLock: 'immediately' }));
    await parts.shell.appState('background');
    expect(kind(parts.shell)).toBe('locked');
    return parts;
  }

  it('does not hand out the automatic prompt while the app is in the background', async () => {
    const { shell } = await lockedWhileAway();
    expect(shell.foreground.get()).toBe(false);
    expect(shell.claimAutoUnlock()).toBe(false);
    // Being refused must not use up the one claim the lock owns.
    await shell.appState('active');
    expect(shell.foreground.get()).toBe(true);
    expect(shell.claimAutoUnlock()).toBe(true);
    expect(shell.claimAutoUnlock()).toBe(false);
  });

  it('still lets a tap on the button open the prompt after the return', async () => {
    const { shell, vault } = await lockedWhileAway();
    await shell.appState('active');
    vault.results.unlock = { status: 'cancelled' };
    await shell.unlock();
    await shell.unlock();
    expect(vault.calls.filter((call) => call === 'unlock')).toHaveLength(3);
  });
});

describe('a biometric answer that races the password', () => {
  it('opens the wallet once when the prompt answers while the password is still opening', async () => {
    const { shell, vault, walletConnect } = harness();
    let answer: (value: Awaited<ReturnType<FakeVault['unlock']>>) => void = () => undefined;
    vault.unlock = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    shell.start();
    const prompt = shell.unlock();
    const typed = shell.opened(true);
    answer({ status: 'unlocked', mustSetPassword: false });
    await Promise.all([prompt, typed]);
    expect(kind(shell)).toBe('migrating');
    expect(walletConnect.start).not.toHaveBeenCalled();
  });

  it('closes the session a late prompt opened when no wallet screen is left to use it', async () => {
    const { shell, vault } = harness();
    let answer: (value: Awaited<ReturnType<FakeVault['unlock']>>) => void = () => undefined;
    vault.unlock = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    shell.start();
    const prompt = shell.unlock();
    shell.phase.set({ kind: 'unavailable' });
    vault.unlocked = true;
    answer({ status: 'unlocked', mustSetPassword: false });
    await prompt;
    expect(vault.calls).toContain('lock');
    expect(vault.unlocked).toBe(false);
  });
});
