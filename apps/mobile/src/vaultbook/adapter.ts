import type { AdapterDeps } from './deps';
import { createGuardianActions } from './guardianActions';
import { createOwnerActions } from './ownerActions';
import { createPairingFlow } from './pairingFlow';
import { createRecoveryActions } from './recoveryActions';
import type { PairingFlow, PairingState, VaultsService } from './service';
import { createSnapshotter } from './snapshot';
import type { Outcome } from './types';

const unavailable: Outcome<never> = { ok: false, reason: 'unavailable' };

/**
 * The one place the vault screens meet the signer, the core and the chain. Every action asks the
 * signer for what it decides, reads the chain from two sources, and reports a plain reason when
 * anything cannot be verified: an answer it cannot check counts as unavailable, never as safe.
 */
export function createVaultsService(deps: AdapterDeps): VaultsService {
  const snapshotter = createSnapshotter(deps);
  const owner = createOwnerActions(deps, snapshotter);
  const guardian = createGuardianActions(deps, snapshotter);
  const recovery = createRecoveryActions(deps, snapshotter);
  return {
    snapshot: () => snapshotter.snapshot(),
    subscribe: (listener) => snapshotter.subscribe(listener),
    prerequisites: owner.prerequisites,
    createVault: (_input, onStep) => owner.createVault(onStep),
    continueSetup: owner.continueSetup,
    startPairing: (input) => createPairingFlow(deps, input, snapshotter),
    executeQueued: owner.executeQueued,
    quoteWithdraw: owner.quoteWithdraw,
    startWithdraw: owner.startWithdraw,
    startEarlyRelease: owner.startEarlyRelease,
    finishEarlyRelease: owner.finishEarlyRelease,
    topUpPlan: owner.topUpPlan,
    topUp: owner.topUp,
    returnLeftover: guardian.returnLeftover,
    stop: guardian.stop,
    stopGuarding: guardian.stopGuarding,
    removeReplaced: guardian.removeReplaced,
    verifyReleaseRequest: guardian.verifyReleaseRequest,
    approveRelease: guardian.approveRelease,
    declineRelease: guardian.declineRelease,
    handoverCode: guardian.handoverCode,
    guardianWords: recovery.guardianWords,
    guardianWordsChecked: recovery.guardianWordsChecked,
    restoreNeedsWords: recovery.restoreNeedsWords,
    restoreGuardianWords: recovery.restoreGuardianWords,
    // The vault a moved frame names cannot be read from the frame in JavaScript, so the reads the
    // signer needs to accept it cannot be made. It stays closed until the signer can name it.
    restoreVault: () => Promise.resolve(unavailable),
    runMigration: recovery.runMigration,
    migrationBackups: recovery.migrationBackups,
    discoverVaults: recovery.discoverVaults,
    verifyCandidate: recovery.verifyCandidate,
    dismissCandidate: recovery.dismissCandidate,
    selectedSegment: () => deps.persona.get().vaultSegment,
    selectSegment: (segment) => {
      deps.persona.set((persona) => ({ ...persona, vaultSegment: segment }));
    },
  };
}

function stoppedFlow(): PairingFlow {
  const state: PairingState = { step: 'stopped', reason: 'unavailable' };
  return {
    state: () => state,
    subscribe: () => () => undefined,
    feed: () => 'invalid',
    next: () => undefined,
    confirm: () => undefined,
    cancel: () => undefined,
  };
}

/** What a screen gets outside a provider: every action says it is unavailable. */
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
  startEarlyRelease: () => Promise.resolve(unavailable),
  finishEarlyRelease: () => Promise.resolve(unavailable),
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
