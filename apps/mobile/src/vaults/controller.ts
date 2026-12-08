import type { Address, Hex } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readBalance } from '../rpc/crossCheck';
import type { VaultSigner } from '../signing/native';
import type { TransactionSigner } from '../signing/signer';
import { saveVault, updateVault, type PersonaData } from '../store/persona';
import { createStore, type Store } from '../store/store';
import type { WalletAccount } from '../wallet/services';
import type { VaultCore } from './core';
import {
  sendTopUp,
  sendVaultOperation,
  type OperationResult,
  type VaultOperation,
} from './operations';
import { loadQueue, type QueueLoad } from './queue';
import type { VaultQueueQuery, VaultQueueResult } from './serverQueue';
import { checkSetup, startSetup, type SetupStart } from './setup';
import type { CooldownHours, VaultField, VaultRecord } from './types';

export type VaultStage =
  | { kind: 'none' }
  /** The creation transaction is being signed or sent. */
  | { kind: 'creating' }
  /** Sent; waiting for the receipt and the check against the chain. */
  | { kind: 'confirming'; hash: Hex }
  /** The chain does not hold what was planned. The vault is never used. */
  | { kind: 'mismatch'; field: VaultField }
  | { kind: 'ready' };

export type VaultNotice =
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'offline' }
  | { kind: 'failed' }
  | { kind: 'reverted' }
  | { kind: 'would-fail'; reason: string | null }
  | { kind: 'short-of-funds'; shortfall: bigint }
  | { kind: 'sent'; what: 'queue' | 'execute' | 'clear-expired' | 'top-up' | 'setup'; hash: Hex };

export interface VaultState {
  stage: VaultStage;
  record: VaultRecord | null;
  /** Null until the first read; `loading` is true while a read is running. */
  queue: QueueLoad | null;
  loading: boolean;
  busy: boolean;
  /** Wei the guardian account holds, or null when it could not be read. */
  guardianBalance: bigint | null;
  notice: VaultNotice | null;
}

export interface VaultControllerDeps {
  chain: SupportedChain;
  account: WalletAccount;
  access: ChainAccess;
  vaultCore: VaultCore;
  vaultSigner: VaultSigner;
  signer: TransactionSigner;
  persona: Store<PersonaData>;
  vaultQueue: (query: VaultQueueQuery) => Promise<VaultQueueResult>;
  vaultWatch: (vault: { chainId: number; safe: Address; delay: Address }) => Promise<boolean>;
  randomSalt: () => Hex;
  nowMs: () => number;
  /** Delay between receipt checks; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
}

export interface VaultController {
  state: Store<VaultState>;
  setup: (input: {
    guardian: Address;
    guardianLabel: string;
    cooldownHours: CooldownHours;
    salt?: Hex;
  }) => Promise<void>;
  refresh: () => Promise<void>;
  queue: (item: Parameters<VaultCore['queueCall']>[1]) => Promise<void>;
  execute: (item: Parameters<VaultCore['executeCall']>[1]) => Promise<void>;
  clearExpired: () => Promise<void>;
  topUp: (amount: bigint) => Promise<void>;
  /** Wei the setup would send to the guardian, or null when the core refuses the plan. */
  reserveFor: (guardian: Address, hours: CooldownHours) => bigint | null;
  markTested: () => void;
  dismissNotice: () => void;
  /** Forgets a mismatched vault attempt and returns to the start. */
  reset: () => void;
}

const confirmPollMs = 3_000;
const confirmAttempts = 60;

function recordOf(deps: VaultControllerDeps): VaultRecord | null {
  return deps.persona.get().vaults.find((entry) => entry.config.chainId === deps.chain.id) ?? null;
}

function noticeOf(result: SetupStart | OperationResult): VaultNotice | null {
  switch (result.kind) {
    case 'cancelled':
    case 'locked':
      return { kind: result.kind };
    case 'blocked':
      return { kind: 'blocked', reasons: result.reasons };
    case 'would-fail':
      return { kind: 'would-fail', reason: result.reason };
    case 'short-of-funds':
      return { kind: 'short-of-funds', shortfall: result.shortfall };
    case 'short-of-fee':
      return { kind: 'short-of-funds', shortfall: result.shortfall };
    case 'unreachable':
      return { kind: 'offline' };
    case 'refused':
    case 'unavailable':
    case 'broadcast-failed':
      return { kind: 'failed' };
    case 'sent':
      return null;
  }
}

/**
 * Everything the vault tab does, one step at a time. A vault is only stored, and only shown
 * as protected, after the core accepted what two chain sources returned for it.
 */
export function createVaultController(deps: VaultControllerDeps): VaultController {
  const initial = recordOf(deps);
  const state = createStore<VaultState>({
    stage: initial === null ? { kind: 'none' } : { kind: 'ready' },
    record: initial,
    queue: null,
    loading: false,
    busy: false,
    guardianBalance: null,
    notice: null,
  });
  const sleep =
    deps.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));
  const patch = (change: Partial<VaultState>): void => {
    state.set((previous) => ({ ...previous, ...change }));
  };

  async function refresh(): Promise<void> {
    const record = state.get().record;
    if (record === null) return;
    const pair = deps.access.signingPair(deps.chain);
    if (pair === null) {
      patch({ queue: { kind: 'unavailable' } });
      return;
    }
    patch({ loading: true });
    const [queue, balance] = await Promise.all([
      loadQueue({ pair, core: deps.vaultCore, vaultQueue: deps.vaultQueue }, record),
      readBalance(pair, record.config.guardian),
    ]);
    patch({
      loading: false,
      queue,
      guardianBalance:
        balance.kind === 'agree' || balance.kind === 'disagree' ? balance.value : null,
    });
  }

  async function confirm(config: VaultRecord['config'], hash: Hex, label: string): Promise<void> {
    for (let attempt = 0; attempt < confirmAttempts; attempt += 1) {
      const result = await checkSetup(deps, config, hash);
      if (result.kind === 'reverted') {
        patch({ stage: { kind: 'none' }, notice: { kind: 'reverted' } });
        return;
      }
      if (result.kind === 'verified') {
        if (result.check.kind === 'protected') {
          const watched = await deps.vaultWatch({
            chainId: config.chainId,
            safe: config.safe,
            delay: config.delay,
          });
          const record: VaultRecord = {
            config,
            guardianLabel: label,
            createdBlock: result.createdBlock,
            createdAtMs: deps.nowMs(),
            watchedAtMs: watched ? deps.nowMs() : null,
            queuedHere: [],
            tested: false,
          };
          deps.persona.set((persona) => saveVault(persona, record));
          patch({
            stage: { kind: 'ready' },
            record,
            notice: { kind: 'sent', what: 'setup', hash },
          });
          await refresh();
        } else if (result.check.kind === 'mismatch') {
          patch({ stage: { kind: 'mismatch', field: result.check.field } });
        } else {
          patch({ stage: { kind: 'none' }, notice: { kind: 'offline' } });
        }
        return;
      }
      await sleep(confirmPollMs);
    }
    patch({ stage: { kind: 'none' }, notice: { kind: 'failed' } });
  }

  async function setup(input: {
    guardian: Address;
    guardianLabel: string;
    cooldownHours: CooldownHours;
    salt?: Hex;
  }): Promise<void> {
    if (state.get().busy) return;
    patch({ busy: true, stage: { kind: 'creating' }, notice: null });
    const result = await startSetup(
      {
        access: deps.access,
        vaultCore: deps.vaultCore,
        signer: deps.vaultSigner,
        randomSalt: deps.randomSalt,
      },
      {
        chain: deps.chain,
        owner: deps.account.address,
        signer: deps.account.signer,
        guardian: input.guardian,
        cooldownHours: input.cooldownHours,
        ...(input.salt === undefined ? {} : { salt: input.salt }),
      },
    );
    if (result.kind !== 'sent') {
      patch({ busy: false, stage: { kind: 'none' }, notice: noticeOf(result) });
      return;
    }
    patch({ busy: false, stage: { kind: 'confirming', hash: result.hash } });
    await confirm(result.config, result.hash, input.guardianLabel);
  }

  async function run(
    operation: VaultOperation,
    what: 'queue' | 'execute' | 'clear-expired',
  ): Promise<void> {
    const record = state.get().record;
    if (record === null || state.get().busy) return;
    patch({ busy: true, notice: null });
    const result = await sendVaultOperation(deps, {
      chain: deps.chain,
      config: record.config,
      signer: deps.account.signer,
      operation,
    });
    if (result.kind === 'sent') {
      if (result.itemHash !== null) {
        const itemHash = result.itemHash;
        deps.persona.set((persona) =>
          updateVault(persona, record.config.safe, (entry) => ({
            ...entry,
            queuedHere: [...entry.queuedHere, itemHash],
          })),
        );
        patch({ record: recordOf(deps) });
      }
      patch({ busy: false, notice: { kind: 'sent', what, hash: result.hash } });
      return;
    }
    patch({ busy: false, notice: noticeOf(result) });
  }

  return {
    state,
    setup,
    refresh,
    queue: (item) => run({ kind: 'queue', item }, 'queue'),
    execute: (item) => run({ kind: 'execute', item }, 'execute'),
    clearExpired: () => run({ kind: 'clear-expired' }, 'clear-expired'),
    async topUp(amount) {
      const record = state.get().record;
      if (record === null || state.get().busy) return;
      patch({ busy: true, notice: null });
      const result = await sendTopUp(deps, {
        chain: deps.chain,
        from: record.config.owner,
        signer: deps.account.signer,
        guardian: record.config.guardian,
        amount,
      });
      patch({
        busy: false,
        notice:
          result.kind === 'sent'
            ? { kind: 'sent', what: 'top-up', hash: result.hash }
            : noticeOf(result),
      });
    },
    reserveFor(guardian, hours) {
      const plan = deps.vaultCore.plan({
        chainId: deps.chain.id,
        owner: deps.account.address,
        guardian,
        cooldownHours: hours,
        salt: deps.randomSalt(),
      });
      return plan.ok ? plan.gasReserve : null;
    },
    markTested() {
      const record = state.get().record;
      if (record === null) return;
      deps.persona.set((persona) =>
        updateVault(persona, record.config.safe, (entry) => ({ ...entry, tested: true })),
      );
      patch({ record: recordOf(deps) });
    },
    dismissNotice: () => {
      patch({ notice: null });
    },
    reset: () => {
      patch({ stage: { kind: 'none' }, notice: null });
    },
  };
}
