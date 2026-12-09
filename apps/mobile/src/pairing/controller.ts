import type {
  PairCompareResult,
  PairedPeer,
  PairedVault,
  PairFailureReason,
  PairFramesResult,
  PairJoinResult,
  PairRole,
  PairSettings,
  PairStepResult,
} from '../../modules/signer';
import { createStore, type Store } from '../store/store';
import { createCollector } from './collector';

/** The native pairing exchange. Keys, nonces and signatures stay behind it. */
export interface PairingPort {
  begin: (
    role: PairRole,
    label: string,
    account: number,
    settings: PairSettings | null,
  ) => Promise<PairStepResult>;
  /** Main phone: pairs the guardian that takes over, for the vault terms the pairing in force already holds. */
  beginReplacement: (label: string) => Promise<PairStepResult>;
  frames: () => Promise<PairFramesResult>;
  accept: (parts: string[]) => Promise<PairStepResult>;
  /**
   * Shows the six digits in a window the signer owns and resolves with what the user decided. The
   * digits and the answer never pass through the app.
   */
  compare: () => Promise<PairCompareResult>;
  /** The vault plan for the stored pairing, signed in the signer. Only the salt is chosen here. */
  plan: (salt: string) => Promise<PairFramesResult>;
  join: (parts: string[]) => Promise<PairJoinResult>;
  cancel: () => Promise<void>;
}

export type ScanStep = 'reply' | 'commit' | 'reveal' | 'plan';

export type PairingState =
  | { kind: 'starting' }
  /** Frames this phone shows for the other one to scan. */
  | { kind: 'show'; step: 'commit' | 'reply' | 'reveal'; parts: string[] }
  /** Waiting for the other phone's frame; `have` of `total` parts are in. */
  | { kind: 'scan'; step: ScanStep; have: number; total: number }
  /** The signer's own window is up with the six digits; nothing about them is known here. */
  | { kind: 'compare' }
  /** Owner: the vault the guardian has to join, as frames to scan. */
  | { kind: 'plan'; parts: string[]; peer: PairedPeer; salt: string }
  | { kind: 'done'; result: PairingResult }
  /** The user saw different digits. Nothing was stored. */
  | { kind: 'mismatch' }
  | { kind: 'failed'; reason: PairFailureReason }
  | { kind: 'cancelled' };

export type PairingResult =
  | {
      role: 'main';
      guardian: string;
      guardianLabel: string;
      salt: string;
      cooldownSecs: number;
    }
  | { role: 'guardian'; vault: PairedVault }
  /** Main phone: the guardian that takes over is paired and held beside the one in force. */
  | { role: 'replacement'; guardian: string; guardianLabel: string };

export interface PairingDeps {
  role: PairRole;
  port: PairingPort;
  /** The name this phone shows to the other, at most 24 bytes. */
  label: string;
  /** The derived account that will own the vault; always 0 for a guardian. */
  account: number;
  /** What the owner proposes; null for a guardian, which learns it from the owner. */
  settings: PairSettings | null;
  randomSalt: () => string;
  /** Main phone only: this pairing is for the guardian that is to replace the one in force. */
  replacement?: boolean;
}

export interface PairingController {
  state: Store<PairingState>;
  start: () => Promise<void>;
  /** Moves from showing frames to scanning the other phone's frame, or to the comparison. */
  next: () => Promise<void>;
  /** Feeds one scanned or pasted text. */
  feed: (text: string) => Promise<void>;
  /** The owner has watched the guardian join. */
  finish: () => void;
  /** A guardian that paired but has not yet scanned the vault plan. */
  resumeAtPlan: () => void;
  cancel: () => Promise<void>;
}

export function createPairingController(deps: PairingDeps): PairingController {
  const state = createStore<PairingState>({ kind: 'starting' });
  const collector = createCollector();
  const owner = deps.role === 'main';
  let busy = false;

  const fail = async (reason: PairFailureReason): Promise<void> => {
    state.set({ kind: 'failed', reason });
    await deps.port.cancel();
  };

  const scan = (step: ScanStep): void => {
    collector.reset();
    state.set({ kind: 'scan', step, have: 0, total: 0 });
  };

  async function showFrames(step: 'commit' | 'reply' | 'reveal'): Promise<boolean> {
    const frames = await deps.port.frames();
    if (frames.status === 'failed') {
      await fail(frames.reason);
      return false;
    }
    state.set({ kind: 'show', step, parts: frames.parts });
    return true;
  }

  async function compare(): Promise<void> {
    state.set({ kind: 'compare' });
    const result = await deps.port.compare();
    if (result.status === 'failed') return fail(result.reason);
    if (result.status === 'discarded') {
      state.set({ kind: 'mismatch' });
      return;
    }
    if (!owner) {
      scan('plan');
      return;
    }
    if (deps.replacement === true) {
      state.set({
        kind: 'done',
        result: {
          role: 'replacement',
          guardian: result.peer.peer,
          guardianLabel: result.peer.peerLabel,
        },
      });
      return;
    }
    const salt = deps.randomSalt();
    const plan = await deps.port.plan(salt);
    if (plan.status === 'failed') return fail(plan.reason);
    state.set({ kind: 'plan', parts: plan.parts, peer: result.peer, salt });
  }

  async function accepted(parts: string[]): Promise<void> {
    const current = state.get();
    if (current.kind !== 'scan') return;
    if (current.step === 'plan') {
      const joined = await deps.port.join(parts);
      if (joined.status === 'failed') return fail(joined.reason);
      state.set({ kind: 'done', result: { role: 'guardian', vault: joined.vault } });
      return;
    }
    const result = await deps.port.accept(parts);
    if (result.status === 'failed') return fail(result.reason);
    if (current.step === 'commit') {
      // The guardian answers with its own frame before it can see the reveal.
      await showFrames('reply');
      return;
    }
    // The owner shows the reveal first, so the guardian can reach the digits too.
    if (current.step === 'reply') {
      await showFrames('reveal');
      return;
    }
    await compare();
  }

  return {
    state,

    async start() {
      collector.reset();
      state.set({ kind: 'starting' });
      const begun =
        deps.replacement === true && owner
          ? await deps.port.beginReplacement(deps.label)
          : await deps.port.begin(deps.role, deps.label, deps.account, deps.settings);
      if (begun.status === 'failed') {
        state.set({ kind: 'failed', reason: begun.reason });
        return;
      }
      if (owner) await showFrames('commit');
      else scan('commit');
    },

    async next() {
      const current = state.get();
      if (current.kind !== 'show') return;
      if (current.step === 'reveal') {
        await compare();
        return;
      }
      scan(current.step === 'commit' ? 'reply' : 'reveal');
    },

    async feed(text) {
      const current = state.get();
      if (current.kind !== 'scan' || busy) return;
      const collected = collector.add(text);
      if (collected.kind === 'ignored') return;
      if (collected.kind === 'partial') {
        state.set({ ...current, have: collected.have, total: collected.total });
        return;
      }
      busy = true;
      try {
        await accepted(collected.parts);
      } finally {
        busy = false;
      }
    },

    finish() {
      const current = state.get();
      if (current.kind !== 'plan') return;
      state.set({
        kind: 'done',
        result: {
          role: 'main',
          guardian: current.peer.peer,
          guardianLabel: current.peer.peerLabel,
          salt: current.salt,
          cooldownSecs: current.peer.cooldownSecs,
        },
      });
    },

    resumeAtPlan() {
      scan('plan');
    },

    async cancel() {
      await deps.port.cancel();
      state.set({ kind: 'cancelled' });
    },
  };
}
