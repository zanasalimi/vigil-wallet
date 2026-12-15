import { getAddress, hexToBytes, isAddressEqual, type Address, type Hex } from 'viem';

import type { RecoveredVaultInput } from '../../modules/signer';
import { guardsAVault } from './bookStore';
import { supportedChains } from '../chains/chains';
import { isBackedUp, saveVault } from '../store/persona';
import { findCreationBlock } from '../vaults/creationBlock';
import {
  readSafeLists,
  storedCandidates,
  verifyRecoveryCandidate,
  withDecoyCandidates,
} from '../vaults/recovery';
import type { AdapterDeps } from './deps';
import { failReasonOf } from './failures';
import { vaultChainId } from './network';
import { vaultPair } from './chain';
import { readCallsAgreed } from '../vaults/chainRead';
import { normalId } from './signerBook';
import type { GuardianWordsResult, RecoveryCandidate } from './service';
import type { Snapshotter } from './snapshot';
import type { FailReason, Outcome } from './types';
import { bookRecord } from './records';
import type { VaultConfig } from '../vaults/types';

const ok = <T>(value: T): Outcome<T> => ({ ok: true, value });
const fail = (reason: FailReason): Outcome<never> => ({ ok: false, reason });

interface Found {
  input: RecoveredVaultInput;
  evidence: readonly Hex[];
  config: VaultConfig;
  foundAt: bigint;
}

const idOf = (safe: string): string => `${String(vaultChainId)}:${safe.toLowerCase()}`;
const shortSafe = (safe: string): string => `${safe.slice(0, 6)}…${safe.slice(-4)}`;

export function createRecoveryActions(deps: AdapterDeps, snap: Pick<Snapshotter, 'changed'>) {
  const found = new Map<string, Found>();

  async function guardianWordsChecked(): Promise<boolean> {
    try {
      return await deps.vault.guardianWordsChecked();
    } catch {
      return false;
    }
  }

  async function guardianWords(): Promise<GuardianWordsResult> {
    try {
      return await deps.vault.showGuardianWords();
    } catch {
      return 'failed';
    }
  }

  async function restoreGuardianWords(): Promise<
    'restored' | 'cancelled' | 'guarding-active' | 'failed'
  > {
    try {
      const result = await deps.vault.restoreGuardianWords();
      return result === 'guarding_active' ? 'guarding-active' : result;
    } catch {
      return 'failed';
    }
  }

  async function runMigration(): Promise<Outcome<void>> {
    const health = await deps.vault.bookHealth();
    if (health.status === 'failed') return fail('unavailable');
    return health.status === 'ok' ? ok(undefined) : fail('unknown');
  }

  async function migrationBackups(): Promise<{ wallet: boolean; guardian: boolean }> {
    const { book } = await deps.book.refresh();
    return {
      wallet: !isBackedUp(deps.persona.get().backup),
      guardian: guardsAVault(book) && !(await guardianWordsChecked()),
    };
  }

  async function discoverVaults(): Promise<Outcome<readonly RecoveryCandidate[]>> {
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    const { book } = await deps.book.refresh();
    const [accounts, guardianKeys] = await Promise.all([
      deps.signer.accounts(),
      deps.vault.guardianKeyAddresses(),
    ]);
    const recoveryDeps = {
      access: deps.access,
      vaultCore: deps.vaultCore,
      chainFor: (id: number) => supportedChains.find((chain) => chain.id === id) ?? null,
    };
    const stored = storedCandidates(deps.persona.get()).filter(
      (candidate) => candidate.chainId === vaultChainId,
    );
    // Every persona checks the same number of candidates; the answers for the pads are dropped.
    const { checked, real } = withDecoyCandidates(stored, vaultChainId);
    const listed: RecoveryCandidate[] = [];
    let unreadable = false;
    for (const [at, candidate] of checked.entries()) {
      const facts = await readSafeLists(pair, candidate.safe);
      if (at >= real) continue;
      if (facts === null) {
        unreadable = true;
        continue;
      }
      const held = book.vaults.some(
        (entry) =>
          entry.state.kind !== 'inactive' &&
          entry.vault.safe.toLowerCase() === candidate.safe.toLowerCase(),
      );
      if (held) continue;
      const own = accounts.find(
        (account) =>
          account.signer.kind === 'derived' &&
          facts.owners.some((owner) => isAddressEqual(owner, account.address)),
      );
      const guardian = guardianKeys.find((key) =>
        facts.owners.some((owner) => isAddressEqual(owner, key as Address)),
      );
      const role = own !== undefined ? 'owner' : guardian !== undefined ? 'guardian' : null;
      const key = own?.address ?? guardian;
      if (role === null || key === undefined) continue;
      const verified = await verifyRecoveryCandidate(
        recoveryDeps,
        candidate,
        getAddress(key),
        role,
      );
      if (verified.kind === 'unreadable') unreadable = true;
      if (verified.kind !== 'verified') continue;
      const foundAt = (await findCreationBlock(pair, candidate.safe)) ?? 0n;
      const config = {
        chainId: vaultChainId,
        safe: verified.safe,
        delay: verified.delay,
        canceller: verified.canceller,
        owner: verified.owner,
        guardian: verified.guardian,
        cooldownSecs: verified.cooldownSecs,
        expirationSecs: 604_800,
      };
      found.set(idOf(verified.safe), {
        input: {
          role,
          account: own?.signer.kind === 'derived' ? own.signer.index : 0,
          config: {
            safe: config.safe,
            delay: config.delay,
            canceller: config.canceller,
            owner: config.owner,
            guardian: config.guardian,
            cooldownSecs: config.cooldownSecs,
            expirationSecs: config.expirationSecs,
          },
          chainId: String(vaultChainId),
          foundAt: foundAt.toString(),
        },
        evidence: verified.evidence,
        config,
        foundAt,
      });
      listed.push({
        id: idOf(verified.safe),
        role,
        name: `Vault ${shortSafe(verified.safe)}`,
        network: 'Base Sepolia',
      });
    }
    return listed.length === 0 && unreadable ? fail('offline') : ok(listed);
  }

  async function verifyCandidate(id: string): Promise<Outcome<void>> {
    const entry = found.get(id);
    if (entry === undefined) return fail('not-paired');
    const result = await deps.vault.pairRecover(entry.input, [...entry.evidence]);
    if (result.status === 'declined') return fail('rejected');
    if (result.status === 'failed') return fail(failReasonOf(result.reason));
    found.delete(id);
    const { book } = await deps.book.refresh();
    const held = book.vaults.find(
      (vault) => vault.vault.safe.toLowerCase() === entry.config.safe.toLowerCase(),
    );
    const pairing = book.pairings.find(
      (candidate) => held !== undefined && normalId(candidate.id) === normalId(held.pairingId),
    );
    if (held !== undefined && pairing !== undefined) {
      deps.persona.set((persona) =>
        saveVault(persona, {
          ...bookRecord(persona, { vault: held, pairing }),
          createdBlock: entry.foundAt,
          createdAtMs: deps.nowMs(),
        }),
      );
    }
    snap.changed();
    return ok(undefined);
  }

  /**
   * A vault its owner handed over, after this phone replaced the old guardian or after a restore. The reads that check it
   * are made here from two sources; the signer decides whether they show the vault the frame names and whether this
   * phone is its guardian.
   */
  async function restoreVault(parts: readonly string[]): Promise<Outcome<{ ownerName: string }>> {
    const moved = deps.vaultCore.movedVault(parts, Math.floor(deps.nowMs() / 1000));
    if (moved === null) return fail('invalid');
    const { book } = await deps.book.refresh();
    const pairing = book.pairings.find(
      (entry) =>
        entry.role === 'guardian' &&
        isAddressEqual(getAddress(entry.peer), moved.owner) &&
        isAddressEqual(getAddress(entry.own), moved.guardian),
    );
    if (pairing === undefined) return fail('not-paired');
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    const evidence = await readCallsAgreed(pair, moved.calls);
    if (evidence === null) return fail('offline');
    const config = deps.vaultCore.movedConfig(
      moved,
      evidence.map((hex) => hexToBytes(hex)),
    );
    if (config?.chainId !== vaultChainId) return fail('mismatch');
    const joined = await deps.vault.pairJoinMoved(pairing.id, [...parts], [...evidence]);
    if (joined.status === 'failed') return fail(failReasonOf(joined.reason));
    snap.changed();
    return ok({ ownerName: pairing.ownerName });
  }

  return {
    guardianWords,
    guardianWordsChecked,
    restoreNeedsWords: async () => !(await guardianWordsChecked()),
    restoreGuardianWords,
    runMigration,
    migrationBackups,
    discoverVaults,
    restoreVault,
    verifyCandidate,
    dismissCandidate: (id: string) => {
      found.delete(id);
    },
  };
}
