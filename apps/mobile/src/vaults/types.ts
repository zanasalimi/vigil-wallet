import type { Address, Hex } from 'viem';

/** The two waiting times a vault offers. The core refuses anything else. */
export const cooldownChoices = [24, 48] as const;
export type CooldownHours = (typeof cooldownChoices)[number];

export const secondsPerHour = 3600;

/**
 * How many vaults' worth of chain reads every persona makes when it looks at its vaults or
 * looks for them. A vault is one per account on the one vault network, and a persona holds a
 * handful of accounts. Padding every persona to this count keeps the number of reads the same
 * whatever it really holds, so the duress persona cannot be told apart by its silence. Only
 * the reads are padded. A persona holds at most this many vaults, which is the limit native
 * code keeps its pins to, so no vault can sit beyond the reads a restore makes.
 */
export const vaultReadSlots = 4;

export interface VaultConfig {
  chainId: number;
  safe: Address;
  delay: Address;
  canceller: Address;
  owner: Address;
  guardian: Address;
  cooldownSecs: number;
  expirationSecs: number;
}

/** One vault this persona created, kept in the sealed persona store. Public chain data only. */
export interface VaultRecord {
  config: VaultConfig;
  guardianLabel: string;
  /** Block the creation confirmed in; the queue is read from here when the server cannot help. */
  createdBlock: bigint;
  createdAtMs: number;
  /** Last successful `POST /v1/vaults/watch`, or null while none has succeeded. */
  watchedAtMs: number | null;
  /** Hashes of the queued items this phone sent, for "Queued from this phone". */
  queuedHere: readonly Hex[];
  /** The test deposit and cancel the setup recommends; false keeps the "Test your vault" banner. */
  tested: boolean;
  /**
   * True after a guardian replacement until the user confirms the new guardian shows the vault.
   * The new phone cannot stop a withdrawal before it has taken the vault on.
   */
  handoverPending?: boolean;
}

/**
 * A creation transaction that was signed but not yet seen confirmed and verified. It outlives
 * a restart so the vault can be checked again from the chain; it is public chain data only.
 */
export interface PendingVault {
  config: VaultConfig;
  guardianLabel: string;
  /** Null until the network accepted the signed transaction. */
  hash: Hex | null;
  startedAtMs: number;
}

/** The guardian phone a pairing agreed on, and the salt it joined the vault with. */
export interface PairedGuardian {
  guardian: Address;
  label: string;
  salt: Hex;
  hours: CooldownHours;
}

/** What the core reads from the Delay module in one go. All times are chain seconds. */
export interface DelayState {
  txNonce: bigint;
  queueNonce: bigint;
  cooldown: bigint;
  expiration: bigint;
  headTimestamp: bigint;
}

/** A call the core built. JavaScript only forwards it to the signer. */
export interface BuiltCall {
  to: Address;
  data: Hex;
  value: bigint;
}

/** One queued withdrawal's call, as it is stored in the Delay module. */
export interface ItemFields {
  to: Address;
  value: bigint;
  data: Hex;
  /** 0 is a call, 1 a delegate call. */
  operation: 0 | 1;
}

export type VaultField =
  | 'singleton'
  | 'proxyCode'
  | 'fallbackHandler'
  | 'owners'
  | 'threshold'
  | 'guard'
  | 'modules'
  | 'delayCode'
  | 'delayOwner'
  | 'delayAvatar'
  | 'delayTarget'
  | 'delayGuard'
  | 'delayCooldown'
  | 'delayExpiration'
  | 'delayModules'
  | 'cancellerCode'
  | 'notDeployed';
