import type { PairingFlow, PairingState, VaultsService } from './service';
import type { Outcome } from './types';

// The one file that will call the generated core bindings (book_view, book_slot_plan,
// pair_verify_release_request, pair_release_reply and the book transitions). Until they are
// generated for this branch every action answers "unavailable", so the screens show their
// plain error state with a retry instead of pretending to work.

const unavailable: Outcome<never> = { ok: false, reason: 'unavailable' };

function stoppedFlow(): PairingFlow {
  const state: PairingState = { step: 'stopped', reason: 'unavailable' };
  return {
    state: () => state,
    subscribe: () => () => undefined,
    feed: () => 'invalid',
    accept: () => undefined,
    decline: () => undefined,
    matches: () => undefined,
    confirm: () => undefined,
    mismatch: () => undefined,
    cancel: () => undefined,
  };
}

export const unavailableVaultsService: VaultsService = {
  snapshot: () => Promise.resolve(unavailable),
  subscribe: () => () => undefined,
  prerequisites: () => Promise.resolve({ backedUp: false, feeShortfall: 0n }),
  createVault: () => Promise.resolve(unavailable),
  continueSetup: () => Promise.resolve(unavailable),
  startPairing: stoppedFlow,
  executeQueued: () => Promise.resolve(unavailable),
  quoteWithdraw: () => Promise.resolve(unavailable),
  startWithdraw: () => Promise.resolve(unavailable),
  topUpPlan: () => Promise.resolve(unavailable),
  topUp: () => Promise.resolve(unavailable),
  returnLeftover: () => Promise.resolve(unavailable),
  stop: () => Promise.resolve(unavailable),
  stopGuarding: () => Promise.resolve(unavailable),
  removeReplaced: () => Promise.resolve(unavailable),
  verifyReleaseRequest: () => Promise.resolve(unavailable),
  approveRelease: () => Promise.resolve(unavailable),
  declineRelease: () => undefined,
  handoverCode: () => Promise.resolve(unavailable),
  guardianWords: () => Promise.resolve('failed'),
  guardianWordsChecked: () => Promise.resolve(false),
  restoreNeedsWords: () => Promise.resolve(false),
  restoreGuardianWords: () => Promise.resolve('failed'),
  restoreVault: () => Promise.resolve(unavailable),
  runMigration: () => Promise.resolve(unavailable),
  migrationBackups: () => Promise.resolve({ wallet: false, guardian: false }),
  discoverVaults: () => Promise.resolve(unavailable),
  verifyCandidate: () => Promise.resolve(unavailable),
  dismissCandidate: () => undefined,
  selectedSegment: () => 'owned',
  selectSegment: () => undefined,
};
