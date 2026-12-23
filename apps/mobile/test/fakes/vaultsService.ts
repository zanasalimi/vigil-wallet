import type { PairingFlow, PairingState, VaultsService } from '../../src/vaultbook/service';
import type { VaultNetwork, VaultSummary, VaultsSnapshot } from '../../src/vaultbook/types';

export const testnet: VaultNetwork = {
  name: 'Base Sepolia',
  test: true,
  symbol: 'ETH',
  decimals: 18,
};

export function vaultSummary(overrides: Partial<VaultSummary> = {}): VaultSummary {
  return {
    id: 'aa',
    key: { chainId: 84532n, safe: '0x00000000000000000000000000000000000000aa' },
    role: 'owner',
    name: 'My vault',
    peerName: 'Sam',
    peerAddress: '0x8F3a91C2d1000000000000000000000000000001',
    status: 'quiet',
    queue: [],
    delayHours: 48,
    legacyKey: false,
    readAt: 1_000,
    balance: 5n * 10n ** 18n,
    tokens: [],
    ...overrides,
  };
}

export function snapshotOf(overrides: Partial<VaultsSnapshot> = {}): VaultsSnapshot {
  return {
    owned: [],
    guarded: [],
    limits: { owned: 4, guarded: 8 },
    network: testnet,
    health: 'ok',
    gas: { balance: 10n ** 16n, perStop: 10n ** 13n },
    offline: false,
    checkedAt: 1_000,
    ...overrides,
  };
}

/** A pairing flow a test can steer: it holds one state and tells its listeners when it moves. */
export function steerableFlow(initial: PairingState): PairingFlow & {
  set: (state: PairingState) => void;
  calls: string[];
} {
  let current = initial;
  const listeners = new Set<() => void>();
  const calls: string[] = [];
  return {
    calls,
    state: () => current,
    set: (state) => {
      current = state;
      listeners.forEach((listener) => {
        listener();
      });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    feed: (text) => {
      calls.push(`feed:${text}`);
      return 'taken';
    },
    next: () => calls.push('next'),
    confirm: () => calls.push('confirm'),
    cancel: () => calls.push('cancel'),
  };
}

const refused = { ok: false, reason: 'unavailable' } as const;

/** Every method answers "unavailable" unless the test gives it something better. */
export function fakeVaultsService(overrides: Partial<VaultsService> = {}): VaultsService {
  let segment: 'owned' | 'guarded' = 'owned';
  return {
    snapshot: () => Promise.resolve({ ok: true, value: snapshotOf() }),
    subscribe: () => () => undefined,
    prerequisites: () => Promise.resolve({ backedUp: true, feeShortfall: 0n, owner: null }),
    createVault: () => Promise.resolve(refused),
    continueSetup: () => Promise.resolve(refused),
    startPairing: () => steerableFlow({ step: 'stopped', reason: 'unavailable' }),
    executeQueued: () => Promise.resolve(refused),
    quoteWithdraw: () => Promise.resolve(refused),
    startWithdraw: () => Promise.resolve(refused),
    startEarlyRelease: () => Promise.resolve(refused),
    finishEarlyRelease: () => Promise.resolve(refused),
    topUpPlan: () => Promise.resolve(refused),
    topUp: () => Promise.resolve(refused),
    returnLeftover: () => Promise.resolve(refused),
    stop: () => Promise.resolve(refused),
    stopGuarding: () => Promise.resolve(refused),
    removeReplaced: () => Promise.resolve(refused),
    verifyReleaseRequest: () => Promise.resolve(refused),
    approveRelease: () => Promise.resolve(refused),
    declineRelease: () => undefined,
    handoverCode: () => Promise.resolve(refused),
    guardianWords: () => Promise.resolve('checked'),
    guardianWordsChecked: () => Promise.resolve(true),
    restoreNeedsWords: () => Promise.resolve(false),
    restoreGuardianWords: () => Promise.resolve('restored'),
    restoreVault: () => Promise.resolve(refused),
    runMigration: () => Promise.resolve(refused),
    migrationBackups: () => Promise.resolve({ wallet: true, guardian: true }),
    discoverVaults: () => Promise.resolve({ ok: true, value: [] }),
    addVaultByAddress: () => Promise.resolve({ ok: true, value: [] }),
    verifyCandidate: () => Promise.resolve(refused),
    dismissCandidate: () => undefined,
    selectedSegment: () => segment,
    selectSegment: (next) => {
      segment = next;
    },
    ...overrides,
  };
}
