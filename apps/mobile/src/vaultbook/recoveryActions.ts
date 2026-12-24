import { getAddress, hexToBytes, isAddress, isAddressEqual, type Address, type Hex } from 'viem';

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

  type Checked =
    { kind: 'listed'; entry: RecoveryCandidate } | { kind: 'unreadable' } | { kind: 'none' };

  /** Reads one vault from the chain and keeps it only if this wallet's own keys are on it. */
  async function checkCandidate(
    pair: NonNullable<ReturnType<typeof vaultPair>>,
    candidate: { chainId: number; safe: Address },
    decoy = false,
  ): Promise<Checked> {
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
    const facts = await readSafeLists(pair, candidate.safe);
    // A pad is read like a real vault so the number of calls is the same, then dropped unseen.
    if (decoy) return { kind: 'none' };
    if (facts === null) return { kind: 'unreadable' };
    const held = book.vaults.some(
      (entry) =>
        entry.state.kind !== 'inactive' &&
        entry.vault.safe.toLowerCase() === candidate.safe.toLowerCase(),
    );
    if (held) return { kind: 'none' };
    const own = accounts.find(
      (account) =>
        account.kind === 'derived' &&
        facts.owners.some((owner) => isAddressEqual(owner, account.address)),
    );
    const guardian = guardianKeys.find((key) =>
      facts.owners.some((owner) => isAddressEqual(owner, key as Address)),
    );
    const role = own !== undefined ? 'owner' : guardian !== undefined ? 'guardian' : null;
    const key = own?.address ?? guardian;
    if (role === null || key === undefined) return { kind: 'none' };
    const verified = await verifyRecoveryCandidate(recoveryDeps, candidate, getAddress(key), role);
    if (verified.kind === 'unreadable') return { kind: 'unreadable' };
    if (verified.kind !== 'verified') return { kind: 'none' };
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
        account: own?.accountIndex ?? 0,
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
    return {
      kind: 'listed',
      entry: {
        id: idOf(verified.safe),
        role,
        name: `Vault ${shortSafe(verified.safe)}`,
        network: 'Base Sepolia',
      },
    };
  }

  async function discoverVaults(): Promise<Outcome<readonly RecoveryCandidate[]>> {
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    const stored = storedCandidates(deps.persona.get()).filter(
      (candidate) => candidate.chainId === vaultChainId,
    );
    // Every persona checks the same number of candidates; the answers for the pads are dropped.
    const { checked, real } = withDecoyCandidates(stored, vaultChainId);
    // Read side by side: one at a time, a slow public node adds up past the screen's patience.
    const results = await Promise.all(
      checked.map((candidate, at) => checkCandidate(pair, candidate, at >= real)),
    );
    const listed = results.flatMap((result) => (result.kind === 'listed' ? [result.entry] : []));
    const unreadable = results.some((result) => result.kind === 'unreadable');
    return listed.length === 0 && unreadable ? fail('offline') : ok(listed);
  }

  /**
   * A vault address from a scanned locator. The address only says where to look: the vault is
   * kept only if this wallet's own owner or guardian key is on it on the chain, so a made-up or
   * someone else's address adds nothing.
   */
  async function addVaultByAddress(safe: string): Promise<Outcome<readonly RecoveryCandidate[]>> {
    const pair = vaultPair(deps.access);
    if (pair === null) return fail('offline');
    if (!isAddress(safe)) return fail('unknown');
    const result = await checkCandidate(pair, { chainId: vaultChainId, safe: getAddress(safe) });
    if (result.kind === 'unreadable') return fail('offline');
    return ok(result.kind === 'listed' ? [result.entry] : []);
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
    addVaultByAddress,
    restoreVault,
    verifyCandidate,
    dismissCandidate: (id: string) => {
      found.delete(id);
    },
  };
}
