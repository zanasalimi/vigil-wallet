import { getAddress, isAddressEqual, zeroAddress, type Address, type Hex } from 'viem';

import type { ReplaceGuardianInput, SafeTxInput } from '../../modules/signer';
import { guardianReplacementWire, sameSafeTx, type SafeTxFields } from '../signing/native';
import { settled } from '../rpc/settled';
import { readHasCode, readSafeNonce } from '../vaults/chainRead';
import { readSafeLists } from '../vaults/recovery';
import type { VaultConfig } from '../vaults/types';
import type { ReaderPair } from '../rpc/access';
import { vaultPair } from './chain';
import { sleeper, type AdapterDeps } from './deps';
import { sameAddresses } from './safeTx';
import type { FailReason } from './types';

/** swapOwner(address,address,address): the one admin call a guardian is asked to approve. */
const swapOwnerSelector = 'e318b52b';
const wordHexLength = 64;

/** What the guardian's phone checked about a request to replace it, and what it must hold still until it signs. */
export interface GuardianReplacement {
  config: VaultConfig;
  tx: SafeTxFields;
  newGuardian: Address;
  /** Where the batch deploys the new canceller. */
  canceller: Address;
  owners: readonly Address[];
  modules: readonly Address[];
}

export type ReplacementRead =
  { ok: true; value: GuardianReplacement } | { ok: false; reason: FailReason };

/** The request as the core reads it, in the shape the rest of the app compares transactions in. */
export function txOf(chainId: number, input: SafeTxInput): SafeTxFields {
  return {
    chainId,
    safe: getAddress(input.safe),
    to: getAddress(input.to),
    value: BigInt(input.value),
    data: `0x${input.data}` satisfies Hex,
    operation: input.operation,
    nonce: BigInt(input.nonce),
  };
}

/**
 * The owner a batch swaps in, if it holds exactly one swapOwner call with a clean address. More than
 * one, or none, is not a replacement this phone can read, so it is not one it approves.
 */
function swappedIn(data: Hex): Address | null {
  const body = data.slice(2).toLowerCase();
  const found: number[] = [];
  for (
    let at = body.indexOf(swapOwnerSelector);
    at !== -1;
    at = body.indexOf(swapOwnerSelector, at + 1)
  ) {
    if (at % 2 === 0) found.push(at);
  }
  const [only] = found;
  if (found.length !== 1 || only === undefined) return null;
  // swapOwner(prevOwner, oldOwner, newOwner): the new one is the third word.
  const start = only + swapOwnerSelector.length + 2 * wordHexLength;
  const word = body.slice(start, start + wordHexLength);
  if (word.length !== wordHexLength || !/^0{24}[0-9a-f]{40}$/.test(word)) return null;
  return getAddress(`0x${word.slice(24)}`);
}

/**
 * The Safe's next number, owners and modules from one look. Null unless that look read all of them,
 * so a number from before a change is never held against owners from after it.
 */
export async function readSafeState(pair: ReaderPair, safe: Address) {
  const [nonce, lists] = await Promise.all([readSafeNonce(pair, safe), readSafeLists(pair, safe)]);
  return nonce === null || lists === null ? null : { nonce, lists };
}

/**
 * A batch the owner's phone asks this phone to sign is a replacement only if it is exactly the one the
 * core builds from fresh reads of the vault for the guardian it names. Anything more or less, such as
 * an extra owner or a changed threshold, is not what the two phones agreed and is refused.
 */
export async function readReplacement(
  deps: Pick<AdapterDeps, 'access' | 'vaultCore' | 'sleep'>,
  config: VaultConfig,
  tx: SafeTxFields,
): Promise<ReplacementRead> {
  const pair = vaultPair(deps.access);
  if (pair === null) return { ok: false, reason: 'offline' };
  const sleep = sleeper(deps);
  const state = await settled(sleep, () => readSafeState(pair, config.safe));
  if (state === null) return { ok: false, reason: 'offline' };
  const { nonce, lists } = state;
  if (nonce !== tx.nonce) return { ok: false, reason: 'stale' };
  const newGuardian = swappedIn(tx.data);
  if (
    newGuardian === null ||
    isAddressEqual(newGuardian, zeroAddress) ||
    isAddressEqual(newGuardian, config.owner) ||
    isAddressEqual(newGuardian, config.guardian)
  ) {
    return { ok: false, reason: 'invalid' };
  }
  // The owner drew the canceller's salt at random, so this phone cannot rebuild the batch alone; the core
  // takes the salt from the proposal and accepts it only if every other byte is what it builds itself.
  const built = deps.vaultCore.replaceGuardianMatching(
    config,
    lists.owners,
    lists.modules,
    newGuardian,
    tx.nonce,
    tx,
  );
  if (built === null || !sameSafeTx(built.tx, tx)) return { ok: false, reason: 'mismatch' };
  // A canceller address that already holds code makes the batch revert, so this phone does not sign it.
  const deployed = await settled(sleep, () => readHasCode(pair, built.after.canceller));
  if (deployed === null) return { ok: false, reason: 'offline' };
  if (deployed) return { ok: false, reason: 'stale' };
  return {
    ok: true,
    value: {
      config,
      tx,
      newGuardian,
      canceller: built.after.canceller,
      owners: lists.owners,
      modules: lists.modules,
    },
  };
}

/**
 * The same reads again at the moment of approval: the screen may have been open for minutes, and the
 * signature must be for the vault as it is now. Null when nothing moved.
 */
export async function recheckReplacement(
  deps: Pick<AdapterDeps, 'access' | 'sleep'>,
  replacement: GuardianReplacement,
): Promise<FailReason | null> {
  const pair = vaultPair(deps.access);
  if (pair === null) return 'offline';
  const { config, tx } = replacement;
  const sleep = sleeper(deps);
  const state = await settled(sleep, () => readSafeState(pair, config.safe));
  if (state === null) return 'offline';
  const { nonce, lists } = state;
  if (
    nonce !== tx.nonce ||
    !sameAddresses(lists.owners, replacement.owners) ||
    !sameAddresses(lists.modules, replacement.modules)
  ) {
    return 'stale';
  }
  const deployed = await settled(sleep, () => readHasCode(pair, replacement.canceller));
  if (deployed === null) return 'offline';
  return deployed ? 'stale' : null;
}

/** What the signer is given to rebuild and compare; it signs nothing the core does not build itself. */
export function replacementInput(replacement: GuardianReplacement): ReplaceGuardianInput {
  return guardianReplacementWire({
    config: replacement.config,
    owners: replacement.owners,
    modules: replacement.modules,
    newGuardian: replacement.newGuardian,
    safeNonce: replacement.tx.nonce,
    proposed: replacement.tx,
  });
}
