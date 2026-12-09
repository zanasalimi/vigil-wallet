import {
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  type Address,
  type Hex,
} from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess, ReaderPair } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import type { VaultCandidate, VaultVerification } from '../wallet/native';
import { verifyVault } from './chainRead';
import type { VaultCore } from './core';
import { delayAbi } from './delayAbi';
import { safeAbi, safeSentinel } from './safeAbi';
import { cooldownChoices, secondsPerHour, type PairedGuardian, type VaultConfig } from './types';

export interface RecoveryDeps {
  access: Pick<ChainAccess, 'signingPair'>;
  vaultCore: Pick<VaultCore, 'readCalls' | 'verify'>;
  /** The supported chain with this id, or null: without its pinned contracts nothing can be checked. */
  chainFor: (chainId: number) => SupportedChain | null;
}

// What every Vigil vault is created with; the core refuses to create any other.
const expirationSecs = 604_800;
const modulePage = 10n;

/** What one source said to one call: the bytes, or that the call reverted. */
type Answer = Hex | 'reverted';

/**
 * A revert is an answer, a dead endpoint is not. A source that fails the call and then cannot
 * even report its head is unreachable, so the whole read fails instead of counting as "no".
 */
async function ask(reader: ChainReader, to: Address, data: Hex): Promise<Answer> {
  try {
    return (await reader.call(to, data)).toLowerCase() as Hex;
  } catch {
    await reader.head();
    return 'reverted';
  }
}

/** Runs the same reads on both sources and keeps the answers only when they are identical. */
async function bothAgree(
  pair: ReaderPair,
  read: (reader: ChainReader) => Promise<Answer[]>,
): Promise<Answer[] | null> {
  try {
    const [first, second] = await Promise.all([read(pair[0]), read(pair[1])]);
    return first.length === second.length && first.every((answer, at) => answer === second[at])
      ? first
      : null;
  } catch {
    return null;
  }
}

interface SafeFacts {
  owners: readonly Address[];
  modules: readonly Address[];
}

function readSafe(answers: readonly Answer[]): SafeFacts | null {
  const [ownersAnswer, modulesAnswer] = answers;
  if (ownersAnswer === undefined || modulesAnswer === undefined) return null;
  if (ownersAnswer === 'reverted' || modulesAnswer === 'reverted') return null;
  try {
    const owners = decodeFunctionResult({
      abi: safeAbi,
      functionName: 'getOwners',
      data: ownersAnswer,
    });
    const [modules, next] = decodeFunctionResult({
      abi: safeAbi,
      functionName: 'getModulesPaginated',
      data: modulesAnswer,
    });
    // More modules than one page, or a page that does not end the list, is not a Vigil vault.
    return next === safeSentinel ? { owners, modules } : null;
  } catch {
    return null;
  }
}

interface DelaySettings {
  cooldownSecs: number;
  expirationSecs: number;
}

/** Null for a module that does not answer like a Delay: it reverted, or sent something else. */
function readDelay(answers: readonly Answer[]): DelaySettings | 'none' {
  const [cooldown, expiration] = answers;
  if (cooldown === undefined || expiration === undefined) return 'none';
  if (cooldown === 'reverted' || expiration === 'reverted') return 'none';
  try {
    const wait = decodeFunctionResult({
      abi: delayAbi,
      functionName: 'txCooldown',
      data: cooldown,
    });
    const expiry = decodeFunctionResult({
      abi: delayAbi,
      functionName: 'txExpiration',
      data: expiration,
    });
    return { cooldownSecs: Number(wait), expirationSecs: Number(expiry) };
  } catch {
    return 'none';
  }
}

const cooldownIsOffered = (secs: number): boolean =>
  cooldownChoices.some((hours) => hours * secondsPerHour === secs);

/**
 * Turns a candidate Safe address into the vault configuration the core verifies, reading the
 * Safe's owners and modules and the Delay's settings from two sources that must agree exactly.
 * Whatever the chain says is only a proposal: the core still compares every pinned code hash, the
 * module sets and the Delay's wiring before the vault counts as found.
 */
export async function verifyRecoveryCandidate(
  deps: RecoveryDeps,
  candidate: VaultCandidate,
  account: Address,
): Promise<VaultVerification> {
  const chain = deps.chainFor(candidate.chainId);
  if (chain === null) return { kind: 'not-a-vault' };
  const pair = deps.access.signingPair(chain);
  if (pair === null) return { kind: 'unreadable' };

  const safeAnswers = await bothAgree(pair, async (reader) => [
    await ask(
      reader,
      candidate.safe,
      encodeFunctionData({ abi: safeAbi, functionName: 'getOwners' }),
    ),
    await ask(
      reader,
      candidate.safe,
      encodeFunctionData({
        abi: safeAbi,
        functionName: 'getModulesPaginated',
        args: [safeSentinel, modulePage],
      }),
    ),
  ]);
  if (safeAnswers === null) return { kind: 'unreadable' };
  const facts = readSafe(safeAnswers);
  if (facts?.owners.length !== 2 || facts.modules.length !== 2) {
    return { kind: 'not-a-vault' };
  }
  const guardian = facts.owners.find((entry) => !isAddressEqual(entry, account));
  if (guardian === undefined || facts.owners.every((entry) => !isAddressEqual(entry, account))) {
    return { kind: 'not-a-vault' };
  }

  // The Safe does not say which module is which, so the one that answers like a Delay is the Delay.
  const settings: { module: Address; delay: DelaySettings | 'none' }[] = [];
  for (const module of facts.modules) {
    const answers = await bothAgree(pair, async (reader) => [
      await ask(reader, module, encodeFunctionData({ abi: delayAbi, functionName: 'txCooldown' })),
      await ask(
        reader,
        module,
        encodeFunctionData({ abi: delayAbi, functionName: 'txExpiration' }),
      ),
    ]);
    if (answers === null) return { kind: 'unreadable' };
    settings.push({ module, delay: readDelay(answers) });
  }
  const delays = settings.flatMap((entry) =>
    entry.delay === 'none' ? [] : [{ module: entry.module, ...entry.delay }],
  );
  const found = delays[0];
  const other = settings.find((entry) => entry.module !== found?.module);
  if (delays.length !== 1 || found === undefined || other === undefined) {
    return { kind: 'not-a-vault' };
  }
  if (!cooldownIsOffered(found.cooldownSecs) || found.expirationSecs !== expirationSecs) {
    return { kind: 'not-a-vault' };
  }

  const config: VaultConfig = {
    chainId: candidate.chainId,
    safe: getAddress(candidate.safe),
    delay: getAddress(found.module),
    canceller: getAddress(other.module),
    owner: getAddress(account),
    guardian: getAddress(guardian),
    cooldownSecs: found.cooldownSecs,
    expirationSecs,
  };
  const check = await verifyVault(pair, deps.vaultCore, config);
  switch (check.kind) {
    case 'protected':
      return {
        kind: 'verified',
        safe: config.safe,
        delay: config.delay,
        guardian: config.guardian,
      };
    case 'mismatch':
      return { kind: 'not-a-vault' };
    case 'error':
    case 'unavailable':
      return { kind: 'unreadable' };
  }
}

export type GuardianStanding = 'paired' | 'confirmed' | 'unconfirmed';

/**
 * Whether the guardian a recovered Safe names is one the owner has vouched for. Owning a Safe
 * proves nothing about who else controls it: anyone can deploy one that lists the restored
 * account as an owner next to their own key, with every pinned code hash and a long cooldown
 * in place. Such a vault passes the chain check and protects nothing, so it counts as
 * protected only once the guardian was paired again on this phone or the owner confirmed the
 * address against the guardian phone.
 */
export function guardianStanding(
  guardian: Address,
  vouched: { paired: PairedGuardian | null; confirmed: readonly Address[] },
): GuardianStanding {
  if (vouched.paired !== null && isAddressEqual(vouched.paired.guardian, guardian)) return 'paired';
  return vouched.confirmed.some((entry) => isAddressEqual(entry, guardian))
    ? 'confirmed'
    : 'unconfirmed';
}
