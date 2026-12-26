// Shapes of the pairing book as the core exposes them, written by hand until the bindings are
// generated. Only the binding adapter touches these; screens see the models below.

export type VaultRole = 'owner' | 'guardian';

export type PinState =
  { kind: 'provisional' } | { kind: 'checked' } | { kind: 'inactive'; successor: string };

export interface BookVaultKey {
  chainId: bigint;
  safe: string;
}

export interface BookPairing {
  id: Uint8Array;
  role: VaultRole;
  own: string;
  peer: string;
  /** The other phone's own label. Untrusted text. */
  peerLabel: string;
  /** What the owner calls the vault, the same on both phones. Untrusted text. */
  ownerName: string;
  cooldownSecs: bigint;
  createdAt: bigint;
  restored: boolean;
}

export interface BookVault {
  pairing: Uint8Array;
  role: VaultRole;
  state: PinState;
  vault: BookVaultKey & { delay: string };
  legacyKey: boolean;
}

export interface BookView {
  pairings: BookPairing[];
  vaults: BookVault[];
  successors: { vault: BookVaultKey; pairing: BookPairing }[];
}

/** What the periodic slot read last saw for one vault. Absent while nothing has been read. */
export interface VaultReading {
  /** Withdrawals waiting, soonest first. */
  queue: readonly QueuedWithdrawal[];
  /** Unix seconds of the read. */
  readAt: number;
  /** Balance of the vault in the chain's native coin, wei. */
  balance: bigint;
  /** The listed tokens the vault holds, never zero. */
  tokens: readonly HeldToken[];
}

/** A listed token the vault holds, read from the chain. */
export interface HeldToken {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  balance: bigint;
}

export interface QueuedWithdrawal {
  nonce: bigint;
  /** Wei. */
  value: bigint;
  to: string;
  /** Unix seconds when it can be released. */
  readyAt: number;
}

export type VaultStatus =
  | 'quiet'
  | 'waiting'
  | 'waiting-to-join'
  | 'not-reachable'
  | 'no-guardian'
  | 'mismatch'
  | 'replaced';

/** One vault as a screen draws it. */
export interface VaultSummary {
  id: string;
  key: BookVaultKey;
  role: VaultRole;
  /** The owner's own name for the vault; a guardian's list shows "{owner}'s vault" instead. */
  name: string;
  /** The other person: the guardian for an owner, the owner for a guardian. */
  peerName: string;
  /** The other phone's address, for its identicon. Public, never a secret. */
  peerAddress: string;
  status: VaultStatus;
  queue: readonly QueuedWithdrawal[];
  delayHours: number;
  legacyKey: boolean;
  /** Unix seconds of the last read, or null before the first. */
  readAt: number | null;
  balance: bigint | null;
  tokens: readonly HeldToken[];
}

export type BookHealth = 'ok' | 'conversion-failed';

export interface VaultNetwork {
  name: string;
  /** True on a test network, where the "Test mode" chip shows. */
  test: boolean;
  symbol: string;
  decimals: number;
}

export interface VaultsSnapshot {
  owned: readonly VaultSummary[];
  guarded: readonly VaultSummary[];
  /** From the core; never typed into copy. */
  limits: { owned: number; guarded: number };
  network: VaultNetwork;
  health: BookHealth;
  /** This wallet's own balance on the vault network, which pays a guardian's fees. */
  gas: { balance: bigint | null; perStop: bigint };
  /** True while the snapshot comes from the last check because the phone is offline. */
  offline: boolean;
  /** Unix seconds this snapshot was last refreshed from the network, null when never. */
  checkedAt: number | null;
}

/** Why a vault action or flow did not finish. Each has its own plain sentence in the copy. */
export type FailReason =
  | 'offline'
  /** The two network sources gave different answers, so nothing was signed or sent. */
  | 'sources-disagree'
  | 'short-of-fee'
  | 'unavailable'
  | 'rejected'
  | 'timeout'
  | 'owned-full'
  | 'guarding-full'
  | 'already-paired'
  | 'self-guarding'
  /** The vault's owner wallet has to be listed and the list is full. */
  | 'wallets-full'
  | 'expired'
  | 'invalid'
  | 'no-matching-key'
  | 'not-paired'
  | 'mismatch'
  | 'peer-full'
  | 'words-cancelled'
  /** The vault changed after the request was made, so nothing was sent. */
  | 'stale'
  /** The network took the transaction and refused it, so nothing changed. */
  | 'reverted'
  /** The transaction was sent and the chain has not shown it yet, so it may still land. */
  | 'unconfirmed'
  /** An earlier release of this vault has not been shown mined yet, so a second could double up. */
  | 'release-pending'
  | 'unknown';

export type Outcome<T> = { ok: true; value: T } | { ok: false; reason: FailReason };
