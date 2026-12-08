import type { Address, Hex } from 'viem';

import { chainById, type SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readBalance, readFees, readNonce } from '../rpc/crossCheck';
import { broadcastTransaction, type BroadcastFailure } from '../send/broadcast';
import { maxFeePerGas as feeCap } from '../send/fees';
import type { VaultSigner } from '../signing/native';
import type { SignerRef } from '../signing/signer';
import { verifyVault, type VaultVerification } from './chainRead';
import type { PlanFailure, VaultCore } from './core';
import type { CooldownHours, VaultConfig } from './types';

export interface SetupDeps {
  access: ChainAccess;
  vaultCore: VaultCore;
  signer: VaultSigner;
  /** 32 random bytes, 0x-prefixed. The salt decides the vault's addresses. */
  randomSalt: () => Hex;
}

export interface SetupInput {
  chain: SupportedChain;
  owner: Address;
  signer: SignerRef;
  guardian: Address;
  cooldownHours: CooldownHours;
  /** The salt the guardian joined the vault with. A new vault makes its own when this is absent. */
  salt?: Hex;
}

export type SetupStart =
  | { kind: 'sent'; hash: Hex; config: VaultConfig }
  | { kind: 'refused'; reason: PlanFailure }
  | { kind: 'unreachable' }
  /** The owner account cannot pay the guardian's gas reserve and the fee; `shortfall` is wei. */
  | { kind: 'short-of-funds'; shortfall: bigint }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' }
  | { kind: 'broadcast-failed'; reason: BroadcastFailure };

/**
 * Plans the vault in the core, reads the nonce, fees and balance from two sources, and sends
 * the one creation transaction through the native sheet. The addresses shown afterwards are
 * the plan's; `checkSetup` proves the chain holds the same thing before the vault is trusted.
 */
export async function startSetup(deps: SetupDeps, input: SetupInput): Promise<SetupStart> {
  const salt = input.salt ?? deps.randomSalt();
  const plan = deps.vaultCore.plan({
    chainId: input.chain.id,
    owner: input.owner,
    guardian: input.guardian,
    cooldownHours: input.cooldownHours,
    salt,
  });
  if (!plan.ok) return { kind: 'refused', reason: plan.reason };

  const pair = deps.access.signingPair(input.chain);
  if (pair === null) return { kind: 'unreachable' };
  const [nonce, fees, balance] = await Promise.all([
    readNonce(pair, input.owner),
    readFees(pair),
    readBalance(pair, input.owner),
  ]);
  if (nonce.kind === 'unavailable' || nonce.kind === 'single') return { kind: 'unreachable' };
  if (fees.kind === 'unavailable' || fees.kind === 'single') return { kind: 'unreachable' };
  if (balance.kind === 'unavailable' || balance.kind === 'single') return { kind: 'unreachable' };

  const maxFeePerGas = feeCap(fees.value.baseFee, fees.value.priorityFee);
  // The layer-one data fee is not in this figure; the sheet shows the full estimate.
  const needed = plan.gasReserve + plan.gasLimit * maxFeePerGas;
  if (balance.value < needed) return { kind: 'short-of-funds', shortfall: needed - balance.value };

  const outcome = await deps.signer.createVault({
    signer: input.signer,
    chainId: input.chain.id,
    owner: input.owner,
    guardian: input.guardian,
    cooldownSecs: plan.config.cooldownSecs,
    salt,
    nonce: nonce.value,
    maxFeePerGas,
    maxPriorityFeePerGas: fees.value.priorityFee,
  });
  if (outcome.kind !== 'signed') return outcome;

  const sent = await broadcastTransaction(deps.access, input.chain, outcome.rawTransaction);
  return sent.ok
    ? { kind: 'sent', hash: sent.hash, config: plan.config }
    : { kind: 'broadcast-failed', reason: sent.reason };
}

export type SetupCheck =
  | { kind: 'pending' }
  | { kind: 'reverted' }
  | { kind: 'verified'; check: VaultVerification; createdBlock: bigint };

/**
 * One look at the creation transaction. Both sources must have the receipt, and "protected" is
 * only ever the core's answer to the vault as the chain holds it, never the plan's own claim.
 */
export async function checkSetup(
  deps: Pick<SetupDeps, 'access' | 'vaultCore'>,
  config: VaultConfig,
  hash: Hex,
): Promise<SetupCheck> {
  const pair = deps.access.signingPair(chainById(config.chainId));
  if (pair === null) return { kind: 'pending' };
  const receipts = await Promise.allSettled(pair.map((reader) => reader.receipt(hash)));
  const [first, second] = receipts;
  if (first?.status !== 'fulfilled' || second?.status !== 'fulfilled') return { kind: 'pending' };
  if (first.value === null || second.value === null) return { kind: 'pending' };
  if (first.value.status === 'reverted' || second.value.status === 'reverted') {
    return { kind: 'reverted' };
  }
  const check = await verifyVault(pair, deps.vaultCore, config);
  const createdBlock =
    first.value.blockNumber > second.value.blockNumber
      ? first.value.blockNumber
      : second.value.blockNumber;
  return { kind: 'verified', check, createdBlock };
}
