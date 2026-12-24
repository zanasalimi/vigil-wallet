import { requireOptionalNativeModule } from 'expo';

import { parseDeviceIntegrity, UNKNOWN_INTEGRITY, type DeviceIntegrity } from './integrity';

export type { AppState, DeviceIntegrity, DeviceState, IntegritySignal } from './integrity';
export { VigilSecretField } from './secretField';
export { VigilPhraseField } from './phraseField';
export type { PhraseFieldState, VigilPhraseFieldProps } from './phraseField';
export type {
  BackupScore,
  SecretFieldState,
  SecretOutcome,
  SecretPurpose,
  SecretSubmitLabel,
  VigilSecretFieldProps,
} from './secretField';

/** A response signed natively with the development key, and how to verify it. */
export interface DevFixture {
  name: string;
  envelope: string;
  requestHash: string;
  chainId: string | null;
  minBlock: string | null;
}

// Everything below is the whole surface JavaScript has to the signer. It deals in opaque
// handles, display data and outcomes. No password, passphrase, recovery word, seed byte or key
// crosses it in either direction: passwords and words are typed and shown in native views, and
// a seed lives in native memory behind a handle until it is provisioned or discarded.

/** Names a seed held in native memory. Meaningless to JavaScript and valid once. */
export type SeedHandle = string & { readonly __seed: unique symbol };

export type HardwareLevel = 'strongbox' | 'tee' | 'enclave' | 'software';

export interface SignerCapabilities {
  /** Whether the device has a screen lock, which presence keys need. */
  screenLock: boolean;
  biometrics: 'none' | 'available' | 'enrolled';
  hardware: HardwareLevel;
}

export type RevealResult = 'done' | 'dismissed';
export type SeedCheckResult = 'passed' | 'failed' | 'dismissed';
/** `invalid` is a phrase whose words are all listed but whose checksum is wrong; the field says so itself. */
export type ImportPhraseResult =
  { status: 'imported'; handle: SeedHandle } | { status: 'invalid' } | { status: 'cancelled' };

export type ProvisionResult =
  | { status: 'provisioned'; presenceKeys: boolean }
  | { status: 'cancelled' }
  | { status: 'failed'; reason: 'hardware' | 'memory' | 'internal' | 'already_provisioned' };

/**
 * The biometric unlock's answer. A password unlock reports through the field's own event. After
 * an unlock with a secret that may no longer be set, such as an old PIN, `mustSetPassword` asks
 * the app to run the password step before anything else.
 */
export type UnlockResult =
  { status: 'unlocked'; mustSetPassword: boolean } | { status: 'cancelled' };
export type BiometricEnrolResult = 'enrolled' | 'cancelled' | 'unavailable';
/** Turning biometrics off asks for the password in a native window first. */
export type BiometricDisableResult = 'disabled' | 'cancelled' | 'failed';
/** What the phone offers, so the app can name it. Android cannot tell more than the sensor's kind. */
export type BiometricSensor = 'face' | 'fingerprint' | 'none';
export type ChangePasswordResult = 'changed' | 'cancelled' | 'failed';
export type SecondPasswordResult = 'set' | 'removed' | 'cancelled' | 'failed';
/** 'checked' means the 3-word check passed during this reveal; viewing alone is only 'done'. */
export type RecoveryPhraseResult = 'checked' | 'done' | 'cancelled' | 'failed';
export type EraseAuth = 'password' | 'device';
/** 'refused' means this path may not erase, such as the device path while the wallet is open. */
export type EraseResult = 'erased' | 'cancelled' | 'refused';

/** Which side of a vault a pairing or a vault is on. */
export type VaultRole = 'owner' | 'guardian';

export type PairFailureReason =
  | 'not_available'
  | 'wrong_order'
  | 'expired'
  | 'failed'
  | 'bad_label'
  | 'bad_params'
  | 'same_key'
  | 'bad_frame'
  | 'commit_mismatch'
  | 'bad_signature'
  | 'randomness'
  | 'locked'
  | 'internal'
  | 'bad_part'
  | 'too_large'
  | 'incomplete'
  | 'inconsistent'
  | 'unknown_version'
  | 'unknown_kind'
  | 'malformed'
  | 'trailing_data'
  | 'plan_mismatch'
  | 'bad_name'
  | 'owned_full'
  | 'guarding_full'
  | 'already_paired'
  | 'self_guarding'
  | 'no_matching_key'
  | 'keys_exhausted'
  | 'not_paired'
  | 'attempts_exhausted'
  /** A recovered vault needs a wallet this persona has no room to list. */
  | 'wallets_full';

export interface PairFailed {
  status: 'failed';
  reason: PairFailureReason;
}

/** The settings both phones build the vault with; the main phone proposes them. */
export interface PairSettings {
  /** Decimal u64. */
  chainId: string;
  cooldownSecs: number;
  expirationSecs: number;
}

/** The key a pairing signs with: a wallet account, or one of the guardian keys (index null for the old one). */
export type PairingKey =
  | { kind: 'account'; index: number; walletId?: WalletId | null }
  | { kind: 'guardian'; address: string; index: number | null };

/** One pairing as the signer's book holds it. Public data; labels and names are untrusted text. */
export interface BookPairing {
  /** The pairing transcript, 32 bytes in hex. */
  id: string;
  role: VaultRole;
  key: PairingKey;
  own: string;
  peer: string;
  peerLabel: string;
  ownerName: string;
  chainId: string;
  cooldownSecs: number;
  expirationSecs: number;
  /** Unix seconds, decimal. */
  createdAt: string;
  /** Recovered from the seed or the guardian words rather than paired on this phone. */
  restored: boolean;
}

/** A vault the native side recognises. Written by the signer alone, so the app only reads it. */
export interface PairedVault {
  chainId: string;
  safe: string;
  delay: string;
  canceller: string;
  guardian: string;
  owner: string;
}

/** `inactive` vaults were forgotten or handed over; `successor` is the zero address after a forget. */
export type BookVaultState =
  { kind: 'provisional' } | { kind: 'checked' } | { kind: 'inactive'; successor: string };

export interface BookVault {
  pairingId: string;
  role: VaultRole;
  state: BookVaultState;
  vault: PairedVault;
  /** Guarded with wallet account 0 of an older guardian install, which stays reserved meanwhile. */
  legacyKey: boolean;
}

/** On an owner phone: the guardian paired to take over a vault, held until the chain shows the change. */
export interface BookSuccessor {
  chainId: string;
  safe: string;
  pairing: BookPairing;
}

export interface PairingBook {
  pairings: BookPairing[];
  vaults: BookVault[];
  successors: BookSuccessor[];
}

export type PairingsResult = { status: 'ok'; book: PairingBook } | PairFailed;
/** `conversion_failed` while a record from before the book could not be converted; it is kept as it was. */
export type BookHealthResult = { status: 'ok' } | { status: 'conversion_failed' } | PairFailed;

export interface VaultLimits {
  owned: number;
  guarded: number;
}

/** One vault slot of a chain's read cycle. Every chain has the same number; pads are read and dropped. */
export interface SlotPlanSlot {
  chainId: string;
  safe: string;
  delay: string;
  real: boolean;
}

export type SlotPlanResult =
  { status: 'ok'; slots: SlotPlanSlot[]; reserves: string[] } | PairFailed;

export type PairStepResult = { status: 'ok' } | PairFailed;
/** `cancelled` when the user left the guardian words window that comes first on a phone that never checked them. */
export type PairBeginGuardianResult = { status: 'ok' } | { status: 'cancelled' } | PairFailed;
export type PairFramesResult = { status: 'ok'; parts: string[] } | PairFailed;
/** What the user decided in the signer's own window; the digits are never part of it. */
export type PairCompareResult =
  { status: 'paired'; pairingId: string } | { status: 'discarded' } | PairFailed;
export type PairJoinResult = { status: 'joined'; vault: PairedVault } | PairFailed;
/** `declined` when the user did not vouch for the other key in the signer's own window. */
export type PairRecoverResult = { status: 'pinned' } | { status: 'declined' } | PairFailed;

/** A vault found again from the seed or the guardian words, as the app read it from the chain. */
export interface RecoveredVaultInput {
  role: VaultRole;
  /** The wallet account of an owned vault; ignored for a guarded one, whose key the core finds itself. */
  account: number;
  config: VaultConfigInput;
  chainId: string;
  /** The block the vault was found at, decimal. */
  foundAt: string;
}

/** `declined` when the user said no in the signer's own window; the signer changed nothing. */
export type PairForgetResult = { status: 'forgotten' } | { status: 'declined' } | PairFailed;

/** A request that passed every check: the fields, the hash the core computed and when it expires. */
export type ReleaseReadResult =
  | { status: 'read'; chainId: string; safeTx: SafeTxInput; hash: string; expiresAt: string }
  | PairFailed;
export type ReleaseAcceptResult = { status: 'accepted'; signature: string } | PairFailed;

/** An `eth_call` the core asks for: `data` is lowercase hex without prefix. */
export interface ChainCall {
  to: string;
  data: string;
}

export type CancelReadsResult = { status: 'ok'; reads: ChainCall[] } | PairFailed;

/** The fee fields of a guardian transaction, all decimal. */
export interface GuardianFee {
  nonce: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  gasLimit: string;
}

/** `stale`: the Delay's counters moved since they were read; read them again. */
export type GuardianTxResult =
  | { status: 'signed'; signedTx: string }
  | { status: 'rejected' }
  | { status: 'blocked'; reasons: string[] }
  | { status: 'stale' }
  | PairFailed;

export type ReleaseApproveResult =
  | { status: 'approved'; parts: string[] }
  | { status: 'rejected' }
  | { status: 'blocked'; reasons: string[] }
  | { status: 'stale' }
  | PairFailed;

/** 'checked' means the 3-word check passed during this showing; viewing alone is only 'done'. */
export type GuardianWordsResult = 'checked' | 'done' | 'cancelled' | 'failed';
/** The check-only window: the 3-word check without showing the words. */
export type GuardianWordsCheckResult = 'checked' | 'cancelled' | 'failed';
/**
 * `guarding_active` once this persona has a guardian pairing or pin keyed by its guardian words, waiting for a
 * vault or forgotten ones included, because that key would change under it.
 */
export type GuardianWordsRestoreResult = 'restored' | 'cancelled' | 'guarding_active' | 'failed';

/** A wallet of the open persona. A never-reused serial, not a position: a removed wallet's id never comes back. */
export type WalletId = number & { readonly __wallet: unique symbol };
export type WalletKind = 'derived' | 'imported' | 'watch';

/** What the app may know about a wallet. Keys, derivation paths and key slots stay native. */
export interface Wallet {
  id: WalletId;
  kind: WalletKind;
  name: string;
  /** EIP-55. */
  address: string;
  canSign: boolean;
  /** An owner pairing is keyed by it. */
  ownsVault: boolean;
  /** The derivation index of a wallet from the recovery phrase; recovering a vault names its owner by it. */
  accountIndex: number | null;
}

export type WalletsResult =
  | {
      status: 'ok';
      wallets: Wallet[];
      limit: number;
      keysExhausted: boolean;
      discoveryPending: boolean;
      backupStale: boolean;
      /** Imported keys the phone holds that have no entry in the list. */
      unlisted: number;
    }
  | { status: 'unreadable'; first: Wallet }
  | { status: 'locked' };

export type NameFailure = 'name_empty' | 'name_too_long' | 'name_address_like' | 'name_taken';
export type WalletFailure =
  | 'full'
  | 'keys_exhausted'
  | NameFailure
  | 'address_taken'
  | 'own_address'
  | 'unreadable'
  | 'locked'
  | 'failed';

export type CheckWalletNameResult =
  { status: 'ok'; name: string } | { status: NameFailure | 'unreadable' | 'locked' | 'failed' };
export type AddWalletResult = { status: 'added'; wallet: Wallet } | { status: WalletFailure };
export type RenameWalletResult =
  { status: 'renamed' } | { status: NameFailure | 'unknown' | 'unreadable' | 'locked' | 'failed' };
export type RemoveWalletResult =
  | 'removed'
  | 'owns_vault'
  | 'last_derived'
  | 'pending'
  | 'unknown'
  | 'cancelled'
  | 'unreadable'
  | 'locked'
  | 'failed';
export type DiscoverWalletsResult =
  | { status: 'done'; added: Wallet[] }
  | { status: 'not_pending' | 'unreadable' | 'locked' | 'failed' };

/** Names a key that waits in native memory. It carries no part of the key. */
export type ImportHandle = string & { readonly __import: unique symbol };
export type ImportKeyBeginResult =
  | { status: 'ready'; handle: ImportHandle; address: string }
  | {
      status: 'cancelled' | 'invalid' | 'key_held' | 'watch_exists' | 'full' | 'locked' | 'failed';
    };
export type ImportKeyCommitResult =
  { status: 'added'; wallet: Wallet } | { status: WalletFailure | 'expired' };

/** Sent after every stored change to the wallet list. `dropped` holds a wallet that became the guardian key. */
export interface WalletsChanged {
  dropped: { id: WalletId; name: string }[];
}

interface SignRequestBase {
  /** The wallet that signs. The signer resolves it against its own stored list; an unlisted id is refused. */
  walletId: WalletId;
  /** Decimal u64. */
  chainId: string;
}

/** A Safe transaction. Gas, refund and gas token fields do not exist: they are always zero. */
export interface SafeTxInput {
  safe: string;
  to: string;
  /** Decimal wei. */
  value: string;
  /** Lowercase hex without prefix. */
  data: string;
  operation: 'call' | 'delegate_call';
  /** The Safe's nonce, decimal. */
  nonce: string;
}

/** What the core builds the one vault-creating transaction from. */
export interface VaultCreateInput {
  owner: string;
  guardian: string;
  /** 86400 or 172800; the core refuses anything else. */
  cooldownSecs: number;
  /** 32 random bytes, lowercase hex without prefix. */
  salt: string;
  /** The owner account's transaction nonce, decimal. */
  nonce: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
}

export interface VaultConfigInput {
  safe: string;
  delay: string;
  canceller: string;
  owner: string;
  guardian: string;
  cooldownSecs: number;
  expirationSecs: number;
}

/**
 * Fresh reads of the vault for a guardian replacement. The admin ticket is not an input: the
 * native side asks the core for one, so JavaScript cannot name it.
 */
/** An owner's replacement: the vault and the pairing that holds the new guardian, and nothing the signer can read from its book. */
export interface OwnReplacementInput {
  safe: string;
  /** Lowercase hex of the pairing id. */
  successor: string;
  owners: string[];
  modules: string[];
  safeNonce: string;
}

export interface ReplaceGuardianInput {
  config: VaultConfigInput;
  owners: string[];
  modules: string[];
  newGuardian: string;
  safeNonce: string;
  /**
   * Set on the guardian: the owner's transaction, which the signer signs only if it is exactly what it builds
   * from the reads above. Absent on the owner, whose signer builds and signs its own.
   */
  proposed?: SafeTxInput;
}

export type SignRequestInput =
  | (SignRequestBase & {
      kind: 'transaction' | 'personal_message' | 'typed_data';
      /** Lowercase hex without prefix: unsigned transaction, message bytes or EIP-712 JSON. */
      payload: string;
    })
  | (SignRequestBase & { kind: 'safe_tx'; safeTx: SafeTxInput })
  | (SignRequestBase & { kind: 'vault_create'; vaultCreate: VaultCreateInput })
  | (SignRequestBase & {
      kind: 'replace_guardian';
      replaceGuardian: ReplaceGuardianInput | OwnReplacementInput;
    });

export interface VerdictInput {
  /** Base64 of the signed envelope exactly as the server returned it. */
  envelope: string;
  /** Lowercase hex of the request hash. */
  requestHash: string;
  /** Decimal u64. */
  minBlock: string;
}

export interface AssetInfoInput {
  token: string;
  symbol: string;
  decimals: number;
  /** The core ignores this and decides from its own token list. */
  listed: boolean;
}

export interface SignContextInput {
  /** `verified: false` means WalletConnect Verify did not confirm the dapp's domain. */
  requester: { kind: 'wallet' } | { kind: 'dapp'; domain: string; verified?: boolean };
  /** Wire names from the reason code registry, only those the app raises. */
  clientCautions: string[];
  assets: AssetInfoInput[];
  head: { baseFeePerGas: string; gasLimit: string; timestamp: string } | null;
  l1FeeEstimate: string | null;
  /**
   * Permit2's answers to the reads the core listed for a Permit2 permit, `result` as lowercase
   * hex without prefix. A permit whose nonce is not the one Permit2 holds is blocked, and so is
   * one with no answer here.
   */
  permit2Reads: { token: string; spender: string; result: string }[];
}

/** The guardian replacement the signer built and signed, exactly as it signed it. */
export interface ReplacementResult {
  tx: SafeTxInput;
  config: {
    safe: string;
    delay: string;
    canceller: string;
    owner: string;
    guardian: string;
    cooldownSecs: number;
    expirationSecs: number;
  };
}

export type SignResult =
  | { status: 'signed'; signature: string; replacement?: ReplacementResult }
  | { status: 'rejected' }
  | { status: 'blocked'; reasons: string[] }
  // The confirmation no longer matches what the core rebuilt: ask for a fresh verdict.
  | { status: 'stale' }
  | { status: 'error' };

export interface OpenedStore {
  token: string;
  /** Base64 of the opened persona document. */
  document: string;
}

export type BackupSealResult =
  | { status: 'sealed' }
  | { status: 'cancelled' }
  | { status: 'failed'; reason: 'memory' | 'internal' };
export type BackupExportResult = 'exported' | 'cancelled' | 'failed';
export type RestoreResult =
  | { status: 'restored' }
  | { status: 'cancelled' }
  | { status: 'failed'; reason: 'no_file' | 'unreadable' | 'memory' | 'internal' };

/** The one event the module sends to the app itself; the field's events go to the field. */
interface NativeEvents {
  addListener(event: 'onDeviceLock', listener: () => void): { remove(): void };
  addListener(
    event: 'onWalletsChanged',
    listener: (event: WalletsChanged) => void,
  ): { remove(): void };
}

interface SignerModule {
  devFixtures(): DevFixture[];
  capabilities(): SignerCapabilities;
  deviceIntegrity(): Promise<unknown>;
  isUnlocked(): boolean;
  biometricsEnrolled(): boolean;
  /** Which sensor the phone has; the app uses it only to name the button. */
  biometricKind(): BiometricSensor;
  /** The enrolled biometrics changed since the last password unlock, so the lock screen says so (P10). */
  biometricsChanged(): boolean;
  /** Biometrics were turned off because they changed, until they are turned on again. */
  biometricsOffByChange(): boolean;
  /** Free tries left before the first wait, told only when few remain; null otherwise. */
  triesLeft(): number | null;
  /** The device-warning signal set the person has already been told about, or null. Install-level. */
  deviceFactsLoad(): Promise<number | null>;
  deviceFactsSave(signalSet: number): Promise<void>;
  generateSeed(wordCount: 12 | 24): Promise<SeedHandle>;
  revealSeed(handle: SeedHandle): Promise<RevealResult>;
  checkSeed(handle: SeedHandle): Promise<SeedCheckResult>;
  /** Takes the words from the on-page phrase field; they never pass through the app. */
  importPhrase(): Promise<ImportPhraseResult>;
  discardSeed(handle: SeedHandle): Promise<void>;
  provision(handle: SeedHandle): Promise<ProvisionResult>;
  /** Biometric only; resolves `cancelled` without a prompt while the password is required. */
  unlock(): Promise<UnlockResult>;
  /**
   * True after a restart, 72 hours without the password, five failed biometric scans or a change
   * to the enrolled biometrics. The lock screen then shows the field without a biometric prompt.
   */
  passwordRequired(): boolean;
  lock(): Promise<void>;
  enrolBiometrics(): Promise<BiometricEnrolResult>;
  /** Asks for the password in a native window, then drops the biometric key. */
  disableBiometrics(): Promise<BiometricDisableResult>;
  /** Native windows for the current password, then the new one and its repeat. */
  changePassword(): Promise<ChangePasswordResult>;
  showRecoveryPhrase(): Promise<RecoveryPhraseResult>;
  /**
   * Blocks screenshots and recording while a screen that shows balances, addresses, words, codes
   * or a request is open. Below Android 13 this is also what keeps it out of recents.
   */
  setScreenSecure(secure: boolean): void;
  /** Marks a system prompt the app is about to open as its own, so it starts no auto-lock. */
  markOwnPrompt(): void;
  /** Milliseconds since a marked prompt opened, or null when none is live (at most 120 s). */
  ownPromptAgeMs(): number | null;
  /** What the open persona is paired with and which vaults it recognises. */
  pairings(): Promise<PairingsResult>;
  bookHealth(): Promise<BookHealthResult>;
  /** `[0]` while wallet account 0 is the guardian key of an older guardian install. */
  reservedAccounts(): Promise<number[]>;
  wallets(): Promise<WalletsResult>;
  checkWalletName(name: string, renaming: WalletId | null): Promise<CheckWalletNameResult>;
  addWallet(name: string): Promise<AddWalletResult>;
  addWatchWallet(address: string, name: string): Promise<AddWalletResult>;
  renameWallet(id: WalletId, name: string): Promise<RenameWalletResult>;
  /** An imported wallet asks for the password in a native window first. `pending` true refuses with `pending`. */
  removeWallet(id: WalletId, pending: boolean): Promise<RemoveWalletResult>;
  /** Always eight addresses: the listed wallets' and inert ones for the empty positions. */
  walletAddressesForRefresh(): Promise<string[]>;
  /** Sixteen addresses while discovery is pending, else null. */
  walletDiscoveryAddresses(): Promise<string[] | null>;
  /** Refused when `addresses` are no longer the open persona's. */
  discoverWallets(addresses: string[], activity: boolean[]): Promise<DiscoverWalletsResult>;
  /** A native window takes the key; JavaScript gets the address it belongs to and a handle, never the key. */
  importKeyBegin(): Promise<ImportKeyBeginResult>;
  importKeyCommit(handle: ImportHandle, name: string): Promise<ImportKeyCommitResult>;
  importKeyDiscard(handle: ImportHandle): Promise<void>;
  vaultLimits(): VaultLimits;
  /** The vaults to read on one chain: always the same number of slots, pads where there is no vault. */
  bookSlotPlan(chainId: string): Promise<SlotPlanResult>;
  /** The 64 guardian key addresses, whose nonces and balances the app reads before a guardian pairing. */
  guardianKeyAddresses(): Promise<string[]>;
  /** Owner: starts a pairing keyed by the derived wallet `walletId` under the terms in `settings`. */
  pairBeginMain(
    label: string,
    walletId: WalletId,
    settings: PairSettings,
    ownerName: string,
  ): Promise<PairStepResult>;
  /**
   * Guardian: starts a pairing. `usedOnChain[i]` says whether guardian key i has a nonce or a balance, so a
   * fresh key is picked. On a phone that never checked its guardian words they are shown first.
   */
  pairBeginGuardian(label: string, usedOnChain: boolean[]): Promise<PairBeginGuardianResult>;
  /**
   * Owner: pairs the guardian that is to take over a vault. The account and the vault terms come from
   * the pairing that holds it, so the app chooses nothing but this phone's label.
   */
  pairBeginReplacement(chainId: string, safe: string, label: string): Promise<PairStepResult>;
  /** The text parts of the frame to show next, as the core encoded them. */
  pairFrames(): Promise<PairFramesResult>;
  pairAccept(parts: string[]): Promise<PairStepResult>;
  /**
   * Shows the six digits in a window the signer owns and resolves with the user's answer. The app
   * never receives the digits and has no call that says they match.
   */
  pairCompare(): Promise<PairCompareResult>;
  /**
   * Owner: the signed vault plan frame for a pairing, to show the guardian. Only the salt, 32
   * bytes in hex, comes from the app; the guardian, owner, network and delay come from the pairing.
   */
  pairPlan(pairingId: string, salt: string): Promise<PairFramesResult>;
  /** Guardian: takes the vault plan frame; the signer pins the vault only if it fits the pairing. */
  pairJoin(pairingId: string, parts: string[]): Promise<PairJoinResult>;
  /** Guardian: a vault handed over after a replacement; the reads must show this phone as its guardian. */
  pairJoinMoved(pairingId: string, parts: string[], snapshot: string[]): Promise<PairJoinResult>;
  /**
   * Owner: the text parts that ask the guardian to co-sign a Safe transaction. `ownerSignature`
   * is this phone's own signature over it, 65 bytes in hex. The pairing and the vault come from the
   * signer's book, so a transaction for any other vault is refused.
   */
  pairRelease(
    chainId: string,
    safeTx: SafeTxInput,
    ownerSignature: string,
  ): Promise<PairFramesResult>;
  /** Owner: the frame that hands a vault whose guardian was just replaced to the new guardian. */
  pairMove(chainId: string, safe: string): Promise<PairFramesResult>;
  pairVaultCode(chainId: string, safe: string): Promise<PairFramesResult>;
  /** Guardian: the request in the scanned or pasted parts, if it is fresh and for a vault this phone guards. */
  pairReleaseRead(parts: string[]): Promise<ReleaseReadResult>;
  /**
   * Guardian: signs the request read last after the signing sheet and returns the parts that carry the
   * signature back. `replacement` is set when the request replaces this guardian; the core rebuilds it.
   */
  pairReleaseApprove(
    chainId: string,
    safe: string,
    replacement: ReplaceGuardianInput | null,
  ): Promise<ReleaseApproveResult>;
  /** Owner: the guardian's signature in the scanned parts, if it is for exactly this transaction. */
  pairReleaseAccept(
    chainId: string,
    safeTx: SafeTxInput,
    parts: string[],
  ): Promise<ReleaseAcceptResult>;
  pairCancel(): Promise<void>;
  /** Guardian: the two Delay reads a cancel is built from. */
  guardianCancelReads(chainId: string, safe: string): Promise<CancelReadsResult>;
  /**
   * Guardian: stops every queued withdrawal of a vault up to `newTxNonce`. The core checks it against the
   * answers to the two reads and builds the call from the vault it holds; the app gives only the fees.
   */
  guardianCancel(
    chainId: string,
    safe: string,
    newTxNonce: string,
    delayReads: string[],
    fee: GuardianFee,
  ): Promise<GuardianTxResult>;
  /** Guardian: the guardian key's balance, less the fee, to the derived wallet `toWalletId` of this persona. */
  guardianSweep(
    chainId: string,
    safe: string,
    toWalletId: WalletId,
    balance: string,
    fee: GuardianFee,
  ): Promise<GuardianTxResult>;
  /**
   * The app's reads of this vault, as the raw results of the core's read list in order (hex). The signer
   * keeps the vault for good only if the core accepts them as the one it stored.
   */
  pairVerified(chainId: string, safe: string, snapshot: string[]): Promise<PairStepResult>;
  /** The reads after a replacement this phone signed; the staged change applies only if the core agrees. */
  pairReplaced(chainId: string, safe: string, snapshot: string[]): Promise<PairStepResult>;
  /**
   * A vault found again from the seed or the guardian words. The core checks the reads against the keys it
   * derives itself, and the user vouches for the other key in the signer's own window unless the book does.
   */
  pairRecover(vault: RecoveredVaultInput, snapshot: string[]): Promise<PairRecoverResult>;
  /**
   * Drops a vault after a native dialog, and after the password while this phone still guards it. The
   * chain is not touched.
   */
  pairForget(chainId: string, safe: string): Promise<PairForgetResult>;
  /**
   * A setup failed or was given up: the plan salt and the unchecked vault are dropped. Dropping a vault
   * asks in a native dialog first; keeping it answers `not_available` and nothing changes.
   */
  pairAbandon(): Promise<PairStepResult>;
  guardianWordsChecked(): Promise<boolean>;
  /** The guardian words in the signer's own window after the password, with the 3-word check offered. */
  showGuardianWords(): Promise<GuardianWordsResult>;
  /** The check alone, after the password, without showing the words. */
  checkGuardianWords(): Promise<GuardianWordsCheckResult>;
  /** Replaces this persona's guardian words with ones typed into the signer's own word picker. */
  restoreGuardianWords(): Promise<GuardianWordsRestoreResult>;
  /** `token` names this session; a later `sealStore` must present it or the write is refused. */
  openStore(): Promise<OpenedStore>;
  sealStore(token: string, document: string): Promise<void>;
  sign(
    request: SignRequestInput,
    verdicts: VerdictInput[],
    context: SignContextInput,
  ): Promise<SignResult>;
  erase(auth: EraseAuth): Promise<EraseResult>;
}

/**
 * Flows whose native half is built apart from the signing core. A build whose native module
 * does not carry one reports the signer as unavailable instead of failing half way through.
 */
interface FlowsModule {
  walletExists(): boolean;
  /** Milliseconds left of the current password lock-out, zero when there is none. */
  lockoutRemainingMs(): number;
  /**
   * Seals the other slot under a new second password, the same from either persona: the open
   * persona's password, the new one (or the one a field staged), a hold and presence.
   */
  setSecondPassword(): Promise<SecondPasswordResult>;
  /** Seals the other slot under a key nobody keeps, after the password, a hold and presence. */
  removeSecondPassword(): Promise<SecondPasswordResult>;
  /** Native password field, Rust strength check and KDF; keeps the sealed file in native memory. */
  sealBackup(): Promise<BackupSealResult>;
  /** Hands the sealed file to the platform share sheet or document picker. */
  exportBackup(): Promise<BackupExportResult>;
  /** Document picker, native backup password field and password creation; restores and unlocks. */
  restoreBackup(): Promise<RestoreResult>;
}

/** One fetched page of the signed flag feed, kept exactly as the server sent it. */
export interface FeedPageInput {
  /** Base64 of the envelope. */
  envelope: string;
  /** Lowercase hex of the request hash. */
  requestHash: string;
}

/** A contract or token a persona wants a wake for. The chain id is decimal. */
export interface FilterEntryInput {
  chainId: string;
  address: string;
}

/**
 * The install's alert state, which the core reads without a persona open. The filter and salt
 * stay native: the push handler sends the fetched pages and gets one answer back.
 */
interface AlertsModule {
  /** The public flag cache as saved last; empty before the first fetch, null on an install without one. */
  installFlagsLoad(): Promise<string | null>;
  installFlagsSave(text: string): Promise<void>;
  /** Whether anything in these pages deserves the fixed notification. Pages that do not verify count as nothing. */
  wakeMatches(pages: FeedPageInput[]): Promise<boolean>;
  /**
   * Replaces the open persona's share of the union filter. The signer keeps the inserts it
   * replaced in its own sealed store, so the app cannot name them.
   */
  updateFilter(entries: FilterEntryInput[]): Promise<void>;
  /** The open slot's decoy account address, derived in the core from the slot's own entropy. */
  decoyAddress(index: number): Promise<string>;
}

const native = requireOptionalNativeModule<
  SignerModule & Partial<FlowsModule> & Partial<AlertsModule> & NativeEvents
>('VigilSigner');

/** Raised when a build has no native signer. Callers treat it as "cannot sign". */
export class SignerUnavailableError extends Error {
  constructor() {
    super('The native signer is not available in this build.');
    this.name = 'SignerUnavailableError';
  }
}

function signer(): SignerModule {
  if (native === null) throw new SignerUnavailableError();
  return native;
}

function flows(): FlowsModule {
  if (
    native?.walletExists === undefined ||
    native.lockoutRemainingMs === undefined ||
    native.setSecondPassword === undefined ||
    native.removeSecondPassword === undefined ||
    native.sealBackup === undefined ||
    native.exportBackup === undefined ||
    native.restoreBackup === undefined
  ) {
    throw new SignerUnavailableError();
  }
  return native as FlowsModule;
}

function alerts(): AlertsModule {
  if (
    native?.installFlagsLoad === undefined ||
    native.installFlagsSave === undefined ||
    native.wakeMatches === undefined ||
    native.updateFilter === undefined ||
    native.decoyAddress === undefined
  ) {
    throw new SignerUnavailableError();
  }
  return native as AlertsModule;
}

/** Development fixtures, or null when this build has no signer module or no development key. */
export function devFixtures(): DevFixture[] | null {
  if (native === null) return null;
  const fixtures = native.devFixtures();
  return fixtures.length === 0 ? null : fixtures;
}

export function capabilities(): SignerCapabilities {
  return signer().capabilities();
}

/**
 * Whether this phone looks rooted or jailbroken and whether the installed app is the one that
 * was released. It is a permanent warning and never a block: signing keeps working. A build
 * without the signer, a native failure or an answer that does not parse is "unknown".
 */
export async function deviceIntegrity(): Promise<DeviceIntegrity> {
  if (native === null) return UNKNOWN_INTEGRITY;
  try {
    return parseDeviceIntegrity(await native.deviceIntegrity());
  } catch {
    return UNKNOWN_INTEGRITY;
  }
}

export function isUnlocked(): boolean {
  return signer().isUnlocked();
}

export function biometricsEnrolled(): boolean {
  return signer().biometricsEnrolled();
}

export function generateSeed(wordCount: 12 | 24): Promise<SeedHandle> {
  return signer().generateSeed(wordCount);
}

export function revealSeed(handle: SeedHandle): Promise<RevealResult> {
  return signer().revealSeed(handle);
}

export function checkSeed(handle: SeedHandle): Promise<SeedCheckResult> {
  return signer().checkSeed(handle);
}

export function importPhrase(): Promise<ImportPhraseResult> {
  return signer().importPhrase();
}

export function discardSeed(handle: SeedHandle): Promise<void> {
  return signer().discardSeed(handle);
}

export function provision(handle: SeedHandle): Promise<ProvisionResult> {
  return signer().provision(handle);
}

export function unlock(): Promise<UnlockResult> {
  return signer().unlock();
}

export function lock(): Promise<void> {
  return signer().lock();
}

export function enrolBiometrics(): Promise<BiometricEnrolResult> {
  return signer().enrolBiometrics();
}

export function biometricKind(): BiometricSensor {
  return signer().biometricKind();
}

export function biometricsChanged(): boolean {
  return signer().biometricsChanged();
}

export function biometricsOffByChange(): boolean {
  return signer().biometricsOffByChange();
}

export function triesLeft(): number | null {
  return signer().triesLeft();
}

export function deviceFactsLoad(): Promise<number | null> {
  return signer().deviceFactsLoad();
}

export function deviceFactsSave(signalSet: number): Promise<void> {
  return signer().deviceFactsSave(signalSet);
}

/**
 * Runs [listener] when the phone locks its screen, after the signer has already locked. Android and iOS
 * both send it, so the shell follows the native lock instead of waiting for the next call to fail.
 * Returns the way to stop listening.
 */
export function onDeviceLock(listener: () => void): () => void {
  const subscription = native?.addListener('onDeviceLock', listener);
  return () => {
    subscription?.remove();
  };
}

export function disableBiometrics(): Promise<BiometricDisableResult> {
  return signer().disableBiometrics();
}

export function changePassword(): Promise<ChangePasswordResult> {
  return signer().changePassword();
}

export function passwordRequired(): boolean {
  return signer().passwordRequired();
}

export function markOwnPrompt(): void {
  signer().markOwnPrompt();
}

export function ownPromptAgeMs(): number | null {
  return signer().ownPromptAgeMs();
}

export function showRecoveryPhrase(): Promise<RecoveryPhraseResult> {
  return signer().showRecoveryPhrase();
}

export function wallets(): Promise<WalletsResult> {
  return signer().wallets();
}

export function checkWalletName(
  name: string,
  renaming: WalletId | null,
): Promise<CheckWalletNameResult> {
  return signer().checkWalletName(name, renaming);
}

export function addWallet(name: string): Promise<AddWalletResult> {
  return signer().addWallet(name);
}

export function addWatchWallet(address: string, name: string): Promise<AddWalletResult> {
  return signer().addWatchWallet(address, name);
}

export function renameWallet(id: WalletId, name: string): Promise<RenameWalletResult> {
  return signer().renameWallet(id, name);
}

export function removeWallet(id: WalletId, pending: boolean): Promise<RemoveWalletResult> {
  return signer().removeWallet(id, pending);
}

export function walletAddressesForRefresh(): Promise<string[]> {
  return signer().walletAddressesForRefresh();
}

export function walletDiscoveryAddresses(): Promise<string[] | null> {
  return signer().walletDiscoveryAddresses();
}

export function discoverWallets(
  addresses: string[],
  activity: boolean[],
): Promise<DiscoverWalletsResult> {
  return signer().discoverWallets(addresses, activity);
}

export function importKeyBegin(): Promise<ImportKeyBeginResult> {
  return signer().importKeyBegin();
}

export function importKeyCommit(
  handle: ImportHandle,
  name: string,
): Promise<ImportKeyCommitResult> {
  return signer().importKeyCommit(handle, name);
}

export function importKeyDiscard(handle: ImportHandle): Promise<void> {
  return signer().importKeyDiscard(handle);
}

/** Runs [listener] after every stored change to the wallet list. Returns the way to stop listening. */
export function onWalletsChanged(listener: (event: WalletsChanged) => void): () => void {
  const subscription = native?.addListener('onWalletsChanged', listener);
  return () => {
    subscription?.remove();
  };
}

export function setScreenSecure(secure: boolean): void {
  signer().setScreenSecure(secure);
}

export function pairings(): Promise<PairingsResult> {
  return signer().pairings();
}

export function bookHealth(): Promise<BookHealthResult> {
  return signer().bookHealth();
}

export function reservedAccounts(): Promise<number[]> {
  return signer().reservedAccounts();
}

export function vaultLimits(): VaultLimits {
  return signer().vaultLimits();
}

export function bookSlotPlan(chainId: string): Promise<SlotPlanResult> {
  return signer().bookSlotPlan(chainId);
}

export function guardianKeyAddresses(): Promise<string[]> {
  return signer().guardianKeyAddresses();
}

export function pairBeginMain(
  label: string,
  walletId: WalletId,
  settings: PairSettings,
  ownerName: string,
): Promise<PairStepResult> {
  return signer().pairBeginMain(label, walletId, settings, ownerName);
}

export function pairBeginGuardian(
  label: string,
  usedOnChain: boolean[],
): Promise<PairBeginGuardianResult> {
  return signer().pairBeginGuardian(label, usedOnChain);
}

export function pairBeginReplacement(
  chainId: string,
  safe: string,
  label: string,
): Promise<PairStepResult> {
  return signer().pairBeginReplacement(chainId, safe, label);
}

export function pairFrames(): Promise<PairFramesResult> {
  return signer().pairFrames();
}

export function pairAccept(parts: string[]): Promise<PairStepResult> {
  return signer().pairAccept(parts);
}

export function pairCompare(): Promise<PairCompareResult> {
  return signer().pairCompare();
}

export function pairPlan(pairingId: string, salt: string): Promise<PairFramesResult> {
  return signer().pairPlan(pairingId, salt);
}

export function pairJoin(pairingId: string, parts: string[]): Promise<PairJoinResult> {
  return signer().pairJoin(pairingId, parts);
}

export function pairJoinMoved(
  pairingId: string,
  parts: string[],
  snapshot: string[],
): Promise<PairJoinResult> {
  return signer().pairJoinMoved(pairingId, parts, snapshot);
}

export function pairMove(chainId: string, safe: string): Promise<PairFramesResult> {
  return signer().pairMove(chainId, safe);
}

/** Guardian: the code that shows a vault this phone guards, to scan again after a restore. */
export function pairVaultCode(chainId: string, safe: string): Promise<PairFramesResult> {
  return signer().pairVaultCode(chainId, safe);
}

export function pairRelease(
  chainId: string,
  safeTx: SafeTxInput,
  ownerSignature: string,
): Promise<PairFramesResult> {
  return signer().pairRelease(chainId, safeTx, ownerSignature);
}

export function pairReleaseRead(parts: string[]): Promise<ReleaseReadResult> {
  return signer().pairReleaseRead(parts);
}

export function pairReleaseApprove(
  chainId: string,
  safe: string,
  replacement: ReplaceGuardianInput | null,
): Promise<ReleaseApproveResult> {
  return signer().pairReleaseApprove(chainId, safe, replacement);
}

export function pairReleaseAccept(
  chainId: string,
  safeTx: SafeTxInput,
  parts: string[],
): Promise<ReleaseAcceptResult> {
  return signer().pairReleaseAccept(chainId, safeTx, parts);
}

export function pairCancel(): Promise<void> {
  return signer().pairCancel();
}

export function guardianCancelReads(chainId: string, safe: string): Promise<CancelReadsResult> {
  return signer().guardianCancelReads(chainId, safe);
}

export function guardianCancel(
  chainId: string,
  safe: string,
  newTxNonce: string,
  delayReads: string[],
  fee: GuardianFee,
): Promise<GuardianTxResult> {
  return signer().guardianCancel(chainId, safe, newTxNonce, delayReads, fee);
}

export function guardianSweep(
  chainId: string,
  safe: string,
  toWalletId: WalletId,
  balance: string,
  fee: GuardianFee,
): Promise<GuardianTxResult> {
  return signer().guardianSweep(chainId, safe, toWalletId, balance, fee);
}

export function pairVerified(
  chainId: string,
  safe: string,
  snapshot: string[],
): Promise<PairStepResult> {
  return signer().pairVerified(chainId, safe, snapshot);
}

export function pairReplaced(
  chainId: string,
  safe: string,
  snapshot: string[],
): Promise<PairStepResult> {
  return signer().pairReplaced(chainId, safe, snapshot);
}

export function pairRecover(
  vault: RecoveredVaultInput,
  snapshot: string[],
): Promise<PairRecoverResult> {
  return signer().pairRecover(vault, snapshot);
}

export function pairForget(chainId: string, safe: string): Promise<PairForgetResult> {
  return signer().pairForget(chainId, safe);
}

export function pairAbandon(): Promise<PairStepResult> {
  return signer().pairAbandon();
}

export function guardianWordsChecked(): Promise<boolean> {
  return signer().guardianWordsChecked();
}

export function showGuardianWords(): Promise<GuardianWordsResult> {
  return signer().showGuardianWords();
}

export function checkGuardianWords(): Promise<GuardianWordsCheckResult> {
  return signer().checkGuardianWords();
}

export function restoreGuardianWords(): Promise<GuardianWordsRestoreResult> {
  return signer().restoreGuardianWords();
}

export function openStore(): Promise<OpenedStore> {
  return signer().openStore();
}

export function sealStore(token: string, document: string): Promise<void> {
  return signer().sealStore(token, document);
}

export function sign(
  request: SignRequestInput,
  verdicts: VerdictInput[],
  context: SignContextInput,
): Promise<SignResult> {
  return signer().sign(request, verdicts, context);
}

export function erase(auth: EraseAuth): Promise<EraseResult> {
  return signer().erase(auth);
}

export function walletExists(): boolean {
  return flows().walletExists();
}

export function lockoutRemainingMs(): number {
  return flows().lockoutRemainingMs();
}

export function setSecondPassword(): Promise<SecondPasswordResult> {
  return flows().setSecondPassword();
}

export function removeSecondPassword(): Promise<SecondPasswordResult> {
  return flows().removeSecondPassword();
}

export function sealBackup(): Promise<BackupSealResult> {
  return flows().sealBackup();
}

export function exportBackup(): Promise<BackupExportResult> {
  return flows().exportBackup();
}

export function restoreBackup(): Promise<RestoreResult> {
  return flows().restoreBackup();
}

export function installFlagsLoad(): Promise<string | null> {
  return alerts().installFlagsLoad();
}

export function installFlagsSave(text: string): Promise<void> {
  return alerts().installFlagsSave(text);
}

export function wakeMatches(pages: FeedPageInput[]): Promise<boolean> {
  return alerts().wakeMatches(pages);
}

export function updateFilter(entries: FilterEntryInput[]): Promise<void> {
  return alerts().updateFilter(entries);
}

export function decoyAddress(index: number): Promise<string> {
  return alerts().decoyAddress(index);
}
