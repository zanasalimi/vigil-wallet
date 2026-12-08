import type {
  PairCodeResult,
  PairConfirmResult,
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
  frames: () => Promise<PairFramesResult>;
  accept: (parts: string[]) => Promise<PairStepResult>;
  code: () => Promise<PairCodeResult>;
  confirm: (matches: boolean) => Promise<PairConfirmResult>;
  join: (parts: string[]) => Promise<PairJoinResult>;
  cancel: () => Promise<void>;
}

export interface PlanFrameInput {
  chainId: string;
  owner: string;
  guardian: string;
  cooldownSecs: number;
  /** 32 random bytes, 0x-prefixed. */
  salt: string;
}

export type ScanStep = 'reply' | 'commit' | 'reveal' | 'plan';

export type PairingState =
  | { kind: 'starting' }
  /** Frames this phone shows for the other one to scan. */
  | { kind: 'show'; step: 'commit' | 'reply'; parts: string[] }
  /** Waiting for the other phone's frame; `have` of `total` parts are in. */
  | { kind: 'scan'; step: ScanStep; have: number; total: number }
  /** The six digits to compare. The owner also shows the reveal frames here. */
  | { kind: 'compare'; code: string; parts: string[] }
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
  | { role: 'guardian'; vault: PairedVault };

export interface PairingDeps {
  role: PairRole;
  port: PairingPort;
  /** The name this phone shows to the other, at most 24 bytes. */
  label: string;
  /** The derived account that will own the vault; always 0 for a guardian. */
  account: number;
  /** What the owner proposes; null for a guardian, which learns it from the owner. */
  settings: PairSettings | null;
  /** The plan frame the core encodes from the vault's parameters. Null when it refuses. */
  encodePlan: (params: PlanFrameInput) => string[] | null;
  randomSalt: () => string;
}

export interface PairingController {
  state: Store<PairingState>;
  start: () => Promise<void>;
  /** Moves from showing frames to scanning the other phone's reply. */
  next: () => void;
  /** Feeds one scanned or pasted text. */
  feed: (text: string) => Promise<void>;
  confirm: (matches: boolean) => Promise<void>;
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

  async function showFrames(step: 'commit' | 'reply'): Promise<boolean> {
    const frames = await deps.port.frames();
    if (frames.status === 'failed') {
      await fail(frames.reason);
      return false;
    }
    state.set({ kind: 'show', step, parts: frames.parts });
    return true;
  }

  async function toCompare(withFrames: boolean): Promise<void> {
    const frames: PairFramesResult = withFrames
      ? await deps.port.frames()
      : { status: 'ok', parts: [] };
    if (frames.status === 'failed') return fail(frames.reason);
    const code = await deps.port.code();
    if (code.status === 'failed') return fail(code.reason);
    state.set({ kind: 'compare', code: code.code, parts: frames.parts });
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
    // The owner shows the reveal together with the digits; the guardian only the digits.
    await toCompare(owner);
  }

  return {
    state,

    async start() {
      collector.reset();
      state.set({ kind: 'starting' });
      const begun = await deps.port.begin(deps.role, deps.label, deps.account, deps.settings);
      if (begun.status === 'failed') {
        state.set({ kind: 'failed', reason: begun.reason });
        return;
      }
      if (owner) await showFrames('commit');
      else scan('commit');
    },

    next() {
      const current = state.get();
      if (current.kind !== 'show') return;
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

    async confirm(matches) {
      const result = await deps.port.confirm(matches);
      if (result.status === 'failed') return fail(result.reason);
      if (result.status === 'discarded') {
        state.set({ kind: 'mismatch' });
        return;
      }
      if (!owner) {
        scan('plan');
        return;
      }
      const salt = deps.randomSalt();
      const parts = deps.encodePlan({
        chainId: result.peer.chainId,
        owner: result.peer.own,
        guardian: result.peer.peer,
        cooldownSecs: result.peer.cooldownSecs,
        salt,
      });
      if (parts === null) return fail('bad_params');
      state.set({ kind: 'plan', parts, peer: result.peer, salt });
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
