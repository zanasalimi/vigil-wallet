import * as core from '@vigil/core-ffi';
import { getAddress, hexToBytes, toHex, type Address, type Hex } from 'viem';

import type { SafeTxFields } from '../signing/native';
import {
  secondsPerHour,
  type DelayState,
  type BuiltCall,
  type CooldownHours,
  type ItemFields,
  type VaultConfig,
  type VaultField,
} from './types';

export interface PlanInput {
  chainId: number;
  owner: Address;
  guardian: Address;
  cooldownHours: CooldownHours;
  /** 32 random bytes, 0x-prefixed. */
  salt: Hex;
}

export type PlanFailure =
  'unsupported-chain' | 'cooldown' | 'same-owner' | 'bad-address' | 'bad-salt' | 'internal';

export type PlanResult =
  | { ok: true; config: VaultConfig; gasReserve: bigint; gasLimit: bigint }
  | { ok: false; reason: PlanFailure };

/** One read the core wants: an `eth_call`, or the contract's code when `data` is null. */
export interface ReadCall {
  to: Address;
  data: Hex | null;
}

/** One owner's 65-byte signature over a Safe transaction, hex. */
export interface OwnerSignature {
  signer: Address;
  signature: Hex;
}

export type VaultCheck =
  | { kind: 'protected' }
  /** The vault on chain differs from the plan; `field` is the first difference the core found. */
  | { kind: 'mismatch'; field: VaultField }
  | { kind: 'error' };

/**
 * Everything the vault screens ask of the Rust core. Calldata, addresses of the pinned
 * contracts and every comparison of what is on chain live in the core; JavaScript only
 * carries the bytes to the chain and back.
 */
export interface VaultCore {
  plan(input: PlanInput): PlanResult;
  readCalls(config: VaultConfig): readonly ReadCall[];
  verify(config: VaultConfig, results: readonly Uint8Array[]): VaultCheck;
  /** Null when the core refuses the item, for example one aimed at the vault itself. */
  queueCall(config: VaultConfig, item: ItemFields): BuiltCall | null;
  executeCall(config: VaultConfig, item: ItemFields): BuiltCall | null;
  skipExpiredCall(config: VaultConfig): BuiltCall | null;
  /** The hash the Delay stores for an item, or null when the core refuses it. */
  itemHash(item: ItemFields): Hex | null;
  /**
   * Guardian only: `cancel(newTxNonce)` on the canceller. Null when the nonce is outside what the
   * Delay state allows, so a stale screen cannot ask for a cancel the chain would refuse.
   */
  cancelCall(config: VaultConfig, state: DelayState, newTxNonce: bigint): BuiltCall | null;
  /**
   * `execTransaction` for a transaction both owners signed, with the signatures in the order the Safe
   * needs. Null when the core refuses the set: a signature that does not recover to its owner, a
   * repeated owner, or a count other than two.
   */
  execCall(
    tx: SafeTxFields,
    owners: readonly Address[],
    signatures: readonly OwnerSignature[],
  ): BuiltCall | null;
  /**
   * The guardian replacement the owner's phone proposed, and the vault as it reads once it has run, but only
   * if it is exactly what the core builds from these fresh reads. `owners` and `modules` are reads in the
   * Safe's list order. Null when the core refuses the reads or the new guardian, or the proposal differs in
   * any byte; the owner's random canceller salt is the one thing the core takes from it.
   */
  replaceGuardianMatching(
    config: VaultConfig,
    owners: readonly Address[],
    modules: readonly Address[],
    newGuardian: Address,
    safeNonce: bigint,
    proposed: SafeTxFields,
  ): GuardianReplacement | null;
  /**
   * Wei the guardian account needs to pay for the cancels the core wants it to be able to make,
   * at `maxFeePerGas`. Null when the core cannot price the chain.
   */
  guardianGasFloor(chainId: number, maxFeePerGas: bigint): bigint | null;
  /**
   * The vault a handed-over frame names, and the calls that check it on chain. The frame is only read here; its signature
   * is checked when the signer uses it. Null for a frame that names no vault.
   */
  movedVault(parts: readonly string[], nowSecs: number): MovedVaultRef | null;
  /** The whole configuration once the reads show exactly that vault; null when they do not. */
  movedConfig(moved: MovedVaultRef, results: readonly Uint8Array[]): VaultConfig | null;
}

/** A vault a handed-over frame names. `vault` stays opaque: it goes back to the core as it came. */
export interface MovedVaultRef {
  vault: core.VaultMove;
  owner: Address;
  guardian: Address;
  safe: Address;
  calls: readonly ReadCall[];
}

/** A guardian replacement as a Safe transaction, and the vault once it has run. */
export interface GuardianReplacement {
  tx: SafeTxFields;
  after: VaultConfig;
}

/** A vault always has two owners and needs both. */
const safeThreshold = 2;

const planFailures: Readonly<Record<string, PlanFailure>> = {
  UnsupportedChain: 'unsupported-chain',
  CooldownNotAllowed: 'cooldown',
  SameOwner: 'same-owner',
  BadAddress: 'bad-address',
  BadSalt: 'bad-salt',
};

function fieldName(): ReadonlyMap<number, VaultField> {
  const f = core.VaultField;
  return new Map<number, VaultField>([
    [f.Singleton, 'singleton'],
    [f.ProxyCode, 'proxyCode'],
    [f.FallbackHandler, 'fallbackHandler'],
    [f.Owners, 'owners'],
    [f.Threshold, 'threshold'],
    [f.Guard, 'guard'],
    [f.Modules, 'modules'],
    [f.DelayCode, 'delayCode'],
    [f.DelayOwner, 'delayOwner'],
    [f.DelayAvatar, 'delayAvatar'],
    [f.DelayTarget, 'delayTarget'],
    [f.DelayGuard, 'delayGuard'],
    [f.DelayCooldown, 'delayCooldown'],
    [f.DelayExpiration, 'delayExpiration'],
    [f.DelayModules, 'delayModules'],
    [f.CancellerCode, 'cancellerCode'],
    [f.NotDeployed, 'notDeployed'],
  ]);
}

interface Tagged {
  tag?: unknown;
  inner?: { field?: unknown };
}

function tagOf(error: unknown): string {
  const { tag } = (typeof error === 'object' && error !== null ? error : {}) as Tagged;
  return typeof tag === 'string' ? tag : 'Internal';
}

function buffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}

function toFfiConfig(config: VaultConfig): core.VaultConfig {
  return { ...config, chainId: BigInt(config.chainId) };
}

function fromFfiConfig(config: core.VaultConfig): VaultConfig {
  return {
    chainId: Number(config.chainId),
    safe: getAddress(config.safe),
    delay: getAddress(config.delay),
    canceller: getAddress(config.canceller),
    owner: getAddress(config.owner),
    guardian: getAddress(config.guardian),
    cooldownSecs: config.cooldownSecs,
    expirationSecs: config.expirationSecs,
  };
}

function toFfiSafeTx(tx: SafeTxFields): core.SafeTx {
  return {
    chainId: BigInt(tx.chainId),
    safe: tx.safe,
    to: tx.to,
    value: tx.value.toString(),
    data: buffer(hexToBytes(tx.data)),
    operation: tx.operation === 'call' ? core.SafeOperation.Call : core.SafeOperation.DelegateCall,
    nonce: tx.nonce.toString(),
  };
}

function toFfiItem(item: ItemFields): core.DelayItem {
  return {
    to: item.to,
    value: item.value.toString(),
    data: buffer(hexToBytes(item.data)),
    operation: item.operation === 0 ? core.SafeOperation.Call : core.SafeOperation.DelegateCall,
  };
}

function builtCall(call: core.ChainCall): BuiltCall {
  return {
    to: getAddress(call.to),
    data: toHex(new Uint8Array(call.data)),
    value: BigInt(call.value),
  };
}

export function coreVault(): VaultCore {
  return {
    plan(input) {
      try {
        const plan = core.vaultPlan({
          chainId: BigInt(input.chainId),
          owner: input.owner,
          guardian: input.guardian,
          cooldownSecs: input.cooldownHours * secondsPerHour,
          salt: buffer(hexToBytes(input.salt)),
        });
        return {
          ok: true,
          config: fromFfiConfig(plan.config),
          gasReserve: BigInt(plan.gasReserve),
          gasLimit: plan.gasLimit,
        };
      } catch (error) {
        return { ok: false, reason: planFailures[tagOf(error)] ?? 'internal' };
      }
    },

    readCalls(config) {
      return core.vaultReadCalls(toFfiConfig(config)).map((call) => {
        const data = new Uint8Array(call.data);
        return { to: getAddress(call.to), data: data.length === 0 ? null : toHex(data) };
      });
    },

    verify(config, results) {
      try {
        core.vaultVerify(toFfiConfig(config), { results: results.map(buffer) });
        return { kind: 'protected' };
      } catch (error) {
        if (tagOf(error) !== 'Mismatch') return { kind: 'error' };
        const field = (error as Tagged).inner?.field;
        const name = typeof field === 'number' ? fieldName().get(field) : undefined;
        return name === undefined ? { kind: 'error' } : { kind: 'mismatch', field: name };
      }
    },

    queueCall(config, item) {
      try {
        return builtCall(core.delayQueueCall(toFfiConfig(config), toFfiItem(item)));
      } catch {
        return null;
      }
    },

    executeCall(config, item) {
      try {
        return builtCall(core.delayExecuteCall(toFfiConfig(config), toFfiItem(item)));
      } catch {
        return null;
      }
    },

    skipExpiredCall(config) {
      try {
        return builtCall(core.delaySkipExpiredCall(toFfiConfig(config)));
      } catch {
        return null;
      }
    },

    cancelCall(config, state, newTxNonce) {
      try {
        return builtCall(
          core.guardianCancelCall(
            toFfiConfig(config),
            {
              txNonce: state.txNonce.toString(),
              queueNonce: state.queueNonce.toString(),
              cooldown: state.cooldown,
              expiration: state.expiration,
              headTimestamp: state.headTimestamp,
            },
            newTxNonce.toString(),
          ),
        );
      } catch {
        return null;
      }
    },

    execCall(tx, owners, signatures) {
      try {
        return builtCall(
          core.safeExecCall(
            toFfiSafeTx(tx),
            [...owners],
            safeThreshold,
            signatures.map((entry) => ({
              signer: entry.signer,
              signature: buffer(hexToBytes(entry.signature)),
            })),
          ),
        );
      } catch {
        return null;
      }
    },

    replaceGuardianMatching(config, owners, modules, newGuardian, safeNonce, proposed) {
      try {
        const built = core.replaceGuardianTxMatching(
          toFfiConfig(config),
          [...owners],
          [...modules],
          newGuardian,
          safeNonce.toString(),
          toFfiSafeTx(proposed),
        );
        return {
          tx: {
            chainId: Number(built.tx.chainId),
            safe: getAddress(built.tx.safe),
            to: getAddress(built.tx.to),
            value: BigInt(built.tx.value),
            data: toHex(new Uint8Array(built.tx.data)),
            operation: built.tx.operation === core.SafeOperation.Call ? 'call' : 'delegate_call',
            nonce: BigInt(built.tx.nonce),
          },
          after: fromFfiConfig(built.config),
        };
      } catch {
        return null;
      }
    },

    movedVault(parts, nowSecs) {
      try {
        const named = core.frameMovedVault(core.frameDecode([...parts], BigInt(nowSecs)));
        return {
          vault: named.vault,
          owner: getAddress(named.vault.owner),
          guardian: getAddress(named.vault.guardian),
          safe: getAddress(named.vault.safe),
          calls: named.readCalls.map((call) => {
            const data = new Uint8Array(call.data);
            return { to: getAddress(call.to), data: data.length === 0 ? null : toHex(data) };
          }),
        };
      } catch {
        return null;
      }
    },

    movedConfig(moved, results) {
      try {
        return fromFfiConfig(core.movedVaultConfig(moved.vault, { results: results.map(buffer) }));
      } catch {
        return null;
      }
    },

    guardianGasFloor(chainId, maxFeePerGas) {
      try {
        const floor = core.guardianGasFloor(BigInt(chainId), maxFeePerGas.toString());
        return floor === undefined ? null : BigInt(floor);
      } catch {
        // The core could not answer, which is the same as not being able to price the chain.
        return null;
      }
    },

    itemHash(item) {
      try {
        return toHex(new Uint8Array(core.delayItemHash(toFfiItem(item))));
      } catch {
        return null;
      }
    },
  };
}
