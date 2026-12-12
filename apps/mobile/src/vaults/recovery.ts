import {
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess, ReaderPair } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import type { PersonaData } from '../store/persona';
import type { VaultCandidate, VaultVerification } from '../wallet/native';
import { verifyVault } from './chainRead';
import type { VaultCore } from './core';
import { delayAbi } from './delayAbi';
import { padVaults } from './padding';
import { safeAbi, safeSentinel } from './safeAbi';
import {
  cooldownChoices,
  secondsPerHour,
  vaultReadSlots,
  type PairedGuardian,
  type VaultConfig,
} from './types';

export interface RecoveryDeps {
  access: Pick<ChainAccess, 'signingPair'>;
  vaultCore: Pick<VaultCore, 'readCalls' | 'verify'>;
  /** The supported chain with this id, or null: without its pinned contracts nothing can be checked. */
  chainFor: (chainId: number) => SupportedChain | null;
}

// What every Vigil vault is created with; the core refuses to create any other.
export const expirationSecs = 604_800;
const modulePage = 10n;

/** What one source said to one call: the bytes, or that the call reverted. */
type Answer = Hex | 'reverted';

/**
 * A revert is an answer, a dead endpoint is not. The head is read after every call, answered or
 * not, so a source that cannot report it makes the whole read fail instead of counting as "no",
 * and so a revert (which a real Safe's other module gives) costs the same requests as an
 * address with nothing behind it.
 */
async function ask(reader: ChainReader, to: Address, data: Hex): Promise<Answer> {
  let answer: Answer;
  try {
    answer = (await reader.call(to, data)).toLowerCase() as Hex;
  } catch {
    answer = 'reverted';
  }
  await reader.head();
  return answer;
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

/**
 * The Safe's owners and modules in the order it lists them, which `swapOwner` and `disableModule` need,
 * read from two sources that must agree exactly. Null for anything less, so a stale or one-sided read
 * is never built on.
 */
export async function readSafeLists(pair: ReaderPair, safe: Address): Promise<SafeFacts | null> {
  const answers = await bothAgree(pair, async (reader) => [
    await ask(reader, safe, encodeFunctionData({ abi: safeAbi, functionName: 'getOwners' })),
    await ask(
      reader,
      safe,
      encodeFunctionData({
        abi: safeAbi,
        functionName: 'getModulesPaginated',
        args: [safeSentinel, modulePage],
      }),
    ),
  ]);
  return answers === null ? null : readSafe(answers);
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
  /** Which of the vault's two keys `account` is: the owner, or the guardian on a phone restored as one. */
  role: 'owner' | 'guardian' = 'owner',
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
  const twoAndTwo = facts?.owners.length === 2 && facts.modules.length === 2 ? facts : null;

  // A candidate that fails early still goes through every later read, against placeholders, and
  // the answers are dropped. Otherwise the number of requests would say whether a candidate is
  // a real vault, and a persona that holds none could be told from one that holds one.
  const other = twoAndTwo?.owners.find((entry) => !isAddressEqual(entry, account));
  const ownsIt = twoAndTwo?.owners.some((entry) => isAddressEqual(entry, account)) === true;

  // The Safe does not say which module is which, so the one that answers like a Delay is the Delay.
  const settings: { module: Address; delay: DelaySettings | 'none' }[] = [];
  for (const module of twoAndTwo?.modules ?? [zeroAddress, zeroAddress]) {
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
  const otherModule = settings.find((entry) => entry.module !== found?.module);
  const config: VaultConfig | null =
    twoAndTwo !== null &&
    ownsIt &&
    other !== undefined &&
    delays.length === 1 &&
    found !== undefined &&
    otherModule !== undefined &&
    cooldownIsOffered(found.cooldownSecs) &&
    found.expirationSecs === expirationSecs
      ? {
          chainId: candidate.chainId,
          safe: getAddress(candidate.safe),
          delay: getAddress(found.module),
          canceller: getAddress(otherModule.module),
          owner: getAddress(role === 'owner' ? account : other),
          guardian: getAddress(role === 'owner' ? other : account),
          cooldownSecs: found.cooldownSecs,
          expirationSecs,
        }
      : null;
  if (config === null) {
    await readAndDrop(pair, deps.vaultCore, {
      chainId: candidate.chainId,
      safe: getAddress(candidate.safe),
      delay: zeroAddress,
      canceller: zeroAddress,
      owner: getAddress(account),
      guardian: zeroAddress,
      cooldownSecs: cooldownChoices[0] * secondsPerHour,
      expirationSecs,
    });
    return { kind: 'not-a-vault' };
  }

  const check = await verifyVault(pair, deps.vaultCore, config);
  switch (check.kind) {
    case 'protected':
      return {
        kind: 'verified',
        safe: config.safe,
        delay: config.delay,
        canceller: config.canceller,
        owner: config.owner,
        guardian: config.guardian,
        cooldownSecs: config.cooldownSecs,
        evidence: check.evidence,
      };
    case 'mismatch':
      return { kind: 'not-a-vault' };
    case 'unavailable':
      return { kind: 'unreadable' };
  }
}

/** The core's reads for a vault that was never found, made only so they cost what a real check does. */
async function readAndDrop(
  pair: ReaderPair,
  vaultCore: Pick<VaultCore, 'readCalls'>,
  config: VaultConfig,
): Promise<void> {
  try {
    const calls = vaultCore.readCalls(config);
    await Promise.all(
      pair.flatMap((reader) =>
        calls.map((call) =>
          (call.data === null ? reader.code(call.to) : reader.call(call.to, call.data)).catch(
            () => '0x',
          ),
        ),
      ),
    );
  } catch {
    // Only the shape of the traffic matters here, not the answers.
  }
}

/**
 * The vaults this persona's own store already lists, so a restored store brings them back for
 * a fresh check instead of being trusted. A phone restored from the seed alone has none.
 */
export function storedCandidates(
  persona: Pick<PersonaData, 'vaults' | 'pendingVaults'>,
): VaultCandidate[] {
  const found: VaultCandidate[] = [];
  for (const { config } of [...persona.vaults, ...persona.pendingVaults]) {
    const seen = found.some(
      (entry) => entry.chainId === config.chainId && isAddressEqual(entry.safe, config.safe),
    );
    if (!seen) found.push({ chainId: config.chainId, safe: config.safe });
  }
  return found;
}

/** What every persona asks discovery to check, so the number of checks does not tell them apart. */
export function withDecoyCandidates(
  candidates: readonly VaultCandidate[],
  chainId: number,
): { checked: readonly VaultCandidate[]; real: number } {
  const real = candidates.slice(0, vaultReadSlots);
  const decoys = padVaults(chainId)
    .slice(0, vaultReadSlots - real.length)
    .map((pad) => ({ chainId, safe: pad.safe }));
  return { checked: [...real, ...decoys], real: real.length };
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
