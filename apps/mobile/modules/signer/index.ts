import { requireOptionalNativeModule } from 'expo';

import { parseDeviceIntegrity, UNKNOWN_INTEGRITY, type DeviceIntegrity } from './integrity';

export type { AppState, DeviceIntegrity, DeviceState, IntegritySignal } from './integrity';
export { VigilSecretField } from './secretField';
export type {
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
export type PickSeedResult = { status: 'imported'; handle: SeedHandle } | { status: 'cancelled' };

export type ProvisionResult =
  | { status: 'provisioned'; presenceKeys: boolean }
  | { status: 'cancelled' }
  | { status: 'failed'; reason: 'hardware' | 'memory' | 'internal' | 'already_provisioned' };

/** What an install is for. Both personas share it and it never changes. */
export type InstallMode = 'wallet' | 'guardian';

/**
 * The biometric unlock's answer. A password unlock reports through the field's own event. After
 * an unlock with a secret that may no longer be set, such as an old PIN, `mustSetPassword` asks
 * the app to run the password step before anything else.
 */
export type UnlockResult =
  { status: 'unlocked'; mustSetPassword: boolean } | { status: 'cancelled' };
export type BiometricEnrolResult = 'enrolled' | 'cancelled' | 'unavailable' | 'pin_rejected';
export type ChangePasswordResult = 'changed' | 'cancelled' | 'failed';
export type SecondPasswordResult = 'set' | 'removed' | 'cancelled' | 'failed';
/** 'checked' means the 3-word check passed during this reveal; viewing alone is only 'done'. */
export type RecoveryPhraseResult = 'checked' | 'done' | 'cancelled' | 'failed';
export type EraseAuth = 'password' | 'device';
export type EraseResult = 'erased' | 'cancelled';

export type PairRole = 'main' | 'guardian';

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
  | 'vaults_full';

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

/** Who this phone agreed on after both users confirmed the six digits. Public data. */
export interface PairedPeer {
  role: PairRole;
  own: string;
  peer: string;
  peerLabel: string;
  chainId: string;
  cooldownSecs: number;
  expirationSecs: number;
  /** Unix seconds, decimal. */
  createdAt: string;
}

/** A vault the native side recognises. Written by the signer alone, so the app only reads it. */
export interface PairedVault {
  chainId: string;
  safe: string;
  delay: string;
  canceller: string;
  /** The guardian the vault was paired with. After a replacement it is the new one, on both phones. */
  guardian: string;
  /** The owner account the vault was paired for. */
  owner: string;
}

export interface PairedState {
  peer: PairedPeer | null;
  vaults: PairedVault[];
  /** On a main phone: the guardian paired to take over, held beside `peer` until the chain shows the change. */
  successor?: PairedPeer | null;
}

export type PairStepResult = { status: 'ok' } | PairFailed;
export type PairFramesResult = { status: 'ok'; parts: string[] } | PairFailed;
/** What the user decided in the signer's own window; the digits are never part of it. */
export type PairCompareResult =
  { status: 'paired'; peer: PairedPeer } | { status: 'discarded' } | PairFailed;
export type PairJoinResult = { status: 'joined'; vault: PairedVault } | PairFailed;
/** `declined` when the user did not vouch for the guardian address in the signer's own window. */
export type PairRecoverResult =
  { status: 'pinned'; vault: PairedVault } | { status: 'declined' } | PairFailed;

/** A vault found again from the seed, as the app read it from the chain. The owner is never part of it. */
export interface RecoveredVault {
  safe: string;
  delay: string;
  canceller: string;
  guardian: string;
  cooldownSecs: number;
}
/** A vault found again on a guardian phone restored from its words. The guardian is this phone's own account. */
export interface RecoveredGuardianVault {
  safe: string;
  delay: string;
  canceller: string;
  /** The vault's other key, which the user vouches for in the signer's own window. */
  owner: string;
  cooldownSecs: number;
}
/** `declined` when the user said no in the signer's own window; the signer changed nothing. */
export type PairForgetResult = { status: 'forgotten' } | { status: 'declined' } | PairFailed;

/** A request that passed every check: the fields, and the hash the core computed from them. */
export type ReleaseReadResult =
  { status: 'read'; chainId: string; safeTx: SafeTxInput; hash: string } | PairFailed;
export type ReleaseAcceptResult = { status: 'accepted'; signature: string } | PairFailed;

/** Which key signs. Mirrors the contract's `Signer`. */
export type SignerRef = { kind: 'derived'; index: number } | { kind: 'imported'; slot: number };

interface SignRequestBase {
  signer: SignerRef;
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
  | (SignRequestBase & { kind: 'replace_guardian'; replaceGuardian: ReplaceGuardianInput });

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

/** An asset as the intent names it. Token ids are decimal strings. */
export type IntentAssetInput =
  | { kind: 'native' }
  | { kind: 'erc20'; token: string }
  | { kind: 'erc721' | 'erc1155'; token: string; tokenId: string };

/**
 * What the user said they meant to do, in their own words. Amounts are decimal base units.
 * The core compares it with what the request does.
 */
export type IntentInput =
  | { kind: 'send'; asset: IntentAssetInput; recipient: string; amount: string }
  | {
      kind: 'swap';
      sell: IntentAssetInput;
      sellAmount: string;
      buy: IntentAssetInput;
      buyMin: string | null;
    }
  | { kind: 'approve'; asset: IntentAssetInput; amount: string | null }
  | { kind: 'sign_in' }
  | { kind: 'not_sure' };

export interface SignContextInput {
  /** `verified: false` means WalletConnect Verify did not confirm the dapp's domain. */
  requester: { kind: 'wallet' } | { kind: 'dapp'; domain: string; verified?: boolean };
  /** Wire names from the reason code registry, only those the app raises. */
  clientCautions: string[];
  assets: AssetInfoInput[];
  head: { baseFeePerGas: string; gasLimit: string; timestamp: string } | null;
  l1FeeEstimate: string | null;
  /** Absent for requests the wallet built itself, which carry their own intent. */
  intent?: IntentInput | null;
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

interface SignerModule {
  devFixtures(): DevFixture[];
  capabilities(): SignerCapabilities;
  deviceIntegrity(): Promise<unknown>;
  isUnlocked(): boolean;
  biometricsEnrolled(): boolean;
  generateSeed(wordCount: 12 | 24): Promise<SeedHandle>;
  revealSeed(handle: SeedHandle): Promise<RevealResult>;
  checkSeed(handle: SeedHandle): Promise<SeedCheckResult>;
  pickSeed(): Promise<PickSeedResult>;
  discardSeed(handle: SeedHandle): Promise<void>;
  provision(handle: SeedHandle, mode: InstallMode): Promise<ProvisionResult>;
  /** Biometric only; resolves `cancelled` without a prompt while the password is required. */
  unlock(): Promise<UnlockResult>;
  /**
   * True after a restart, 72 hours without the password, five failed biometric scans or a change
   * to the enrolled biometrics. The lock screen then shows the field without a biometric prompt.
   */
  passwordRequired(): boolean;
  lock(): Promise<void>;
  enrolBiometrics(): Promise<BiometricEnrolResult>;
  disableBiometrics(): Promise<void>;
  /** Native windows for the current password, then the new one and its repeat. */
  changePassword(): Promise<ChangePasswordResult>;
  showRecoveryPhrase(): Promise<RecoveryPhraseResult>;
  address(index: number): Promise<string>;
  /** Throws while locked. Known only once a persona is open. */
  installMode(): InstallMode;
  paired(): PairedState;
  /**
   * Blocks screenshots and recording while a screen that shows balances, addresses, words, codes
   * or a request is open. Below Android 13 this is also what keeps it out of recents.
   */
  setScreenSecure(secure: boolean): void;
  /** Marks a system prompt the app is about to open as its own, so it starts no auto-lock. */
  markOwnPrompt(): void;
  /** Milliseconds since a marked prompt opened, or null when none is live (at most 120 s). */
  ownPromptAgeMs(): number | null;
  pairBegin(
    role: PairRole,
    label: string,
    account: number,
    settings: PairSettings | null,
  ): Promise<PairStepResult>;
  /**
   * Main phone: pairs the guardian that is to take over a vault. The account and the vault terms come from
   * the pairing in force, so the app chooses nothing but this phone's label. The result is kept beside that
   * pairing, which stays until the chain shows the change.
   */
  pairBeginReplacement(label: string): Promise<PairStepResult>;
  /** The text parts of the frame to show next, as the core encoded them. */
  pairFrames(): Promise<PairFramesResult>;
  pairAccept(parts: string[]): Promise<PairStepResult>;
  /**
   * Shows the six digits in a window the signer owns and resolves with the user's answer. The app
   * never receives the digits and has no call that says they match.
   */
  pairCompare(): Promise<PairCompareResult>;
  /** The guardian takes the vault plan frame; the signer pins the vault only if it fits the pairing. */
  /**
   * The signed vault plan frame for the stored pairing, to show the guardian. Only the salt, 32
   * bytes in hex, comes from the app; the guardian, owner, network and delay come from the pairing.
   */
  pairPlan(salt: string): Promise<PairFramesResult>;
  pairJoin(parts: string[]): Promise<PairJoinResult>;
  /**
   * Main phone: the text parts that ask the guardian to co-sign a Safe transaction. `ownerSignature`
   * is this phone's own signature over it, 65 bytes in hex. The pairing and the vault come from the
   * signer's stored record, so a transaction for any other vault is refused.
   */
  pairRelease(
    chainId: string,
    safeTx: SafeTxInput,
    ownerSignature: string,
  ): Promise<PairFramesResult>;
  /**
   * Main phone: the frame that hands a vault whose guardian was just replaced to the new guardian. It is
   * built from the pin and the pairing the signer stored, and only for a vault whose pinned guardian is
   * the one this phone is now paired with.
   */
  pairMove(chainId: string, safe: string): Promise<PairFramesResult>;
  /** Guardian: the request in the scanned parts, if it is fresh, from the paired main phone and for a vault this phone guards. */
  pairReleaseRead(parts: string[]): Promise<ReleaseReadResult>;
  /** Guardian: the text parts that carry its 65-byte signature over the transaction back. */
  pairReleaseAnswer(
    chainId: string,
    safeTx: SafeTxInput,
    signature: string,
  ): Promise<PairFramesResult>;
  /** Main phone: the guardian's signature in the scanned parts, if it is for exactly this transaction. */
  pairReleaseAccept(
    chainId: string,
    safeTx: SafeTxInput,
    parts: string[],
  ): Promise<ReleaseAcceptResult>;
  pairCancel(): Promise<void>;
  /**
   * The app's reads of this vault, as the raw results of the core's read list in order (hex). The signer
   * keeps the pin for good only if the core accepts them as the vault it stored; the app's word is not enough.
   */
  pairVerified(chainId: string, safe: string, snapshot: string[]): Promise<PairStepResult>;
  /**
   * The app's reads of the vault after a replacement this phone signed, in the same form. The signer
   * applies the pin it staged when it signed, and only if the core accepts the reads as that pin and,
   * on a main phone, the old guardian's signature has arrived; otherwise it refuses and the pin stays.
   */
  pairReplaced(chainId: string, safe: string, snapshot: string[]): Promise<PairStepResult>;
  /**
   * A vault found again from the seed. The signer checks the reads with the core against the account it
   * derives itself, then has the user vouch for the guardian address in its own window unless this phone
   * is paired with that guardian already, and only then pins the vault.
   */
  pairRecover(
    chainId: string,
    account: number,
    vault: RecoveredVault,
    snapshot: string[],
  ): Promise<PairRecoverResult>;
  /**
   * A guardian phone restored from its words. The signer checks the reads with the core against the account it
   * derives itself as the guardian, has the user vouch for the owner's address in its own window, and only then pins
   * the vault. Stopping a withdrawal works afterwards; anything that needs the main phone waits for a new pairing.
   */
  pairRecoverGuardian(
    chainId: string,
    vault: RecoveredGuardianVault,
    snapshot: string[],
  ): Promise<PairRecoverResult>;
  /**
   * The guardian drops a vault after a native dialog, and after the PIN while it is still the vault's guardian. The
   * chain is not touched: the vault still needs this phone's key.
   */
  pairForget(chainId: string, safe: string): Promise<PairForgetResult>;
  /**
   * A setup failed or was given up: the signer drops the plan salt and the unchecked pin, so the
   * next attempt needs a new plan. The salt cannot be dropped from JavaScript, which never holds it.
   */
  pairAbandon(): Promise<PairStepResult>;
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
  restoreBackup(mode: InstallMode): Promise<RestoreResult>;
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
  SignerModule & Partial<FlowsModule> & Partial<AlertsModule>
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

export function pickSeed(): Promise<PickSeedResult> {
  return signer().pickSeed();
}

export function discardSeed(handle: SeedHandle): Promise<void> {
  return signer().discardSeed(handle);
}

export function provision(handle: SeedHandle, mode: InstallMode): Promise<ProvisionResult> {
  return signer().provision(handle, mode);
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

export function disableBiometrics(): Promise<void> {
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

export function address(index: number): Promise<string> {
  return signer().address(index);
}

export function installMode(): InstallMode {
  return signer().installMode();
}

export function paired(): PairedState {
  return signer().paired();
}

export function setScreenSecure(secure: boolean): void {
  signer().setScreenSecure(secure);
}

export function pairBegin(
  role: PairRole,
  label: string,
  account: number,
  settings: PairSettings | null,
): Promise<PairStepResult> {
  return signer().pairBegin(role, label, account, settings);
}

export function pairBeginReplacement(label: string): Promise<PairStepResult> {
  return signer().pairBeginReplacement(label);
}

export function pairMove(chainId: string, safe: string): Promise<PairFramesResult> {
  return signer().pairMove(chainId, safe);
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

export function pairJoin(parts: string[]): Promise<PairJoinResult> {
  return signer().pairJoin(parts);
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

export function pairReleaseAnswer(
  chainId: string,
  safeTx: SafeTxInput,
  signature: string,
): Promise<PairFramesResult> {
  return signer().pairReleaseAnswer(chainId, safeTx, signature);
}

export function pairReleaseAccept(
  chainId: string,
  safeTx: SafeTxInput,
  parts: string[],
): Promise<ReleaseAcceptResult> {
  return signer().pairReleaseAccept(chainId, safeTx, parts);
}

export function pairPlan(salt: string): Promise<PairFramesResult> {
  return signer().pairPlan(salt);
}

export function pairCancel(): Promise<void> {
  return signer().pairCancel();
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
  chainId: string,
  account: number,
  vault: RecoveredVault,
  snapshot: string[],
): Promise<PairRecoverResult> {
  return signer().pairRecover(chainId, account, vault, snapshot);
}

export function pairRecoverGuardian(
  chainId: string,
  vault: RecoveredGuardianVault,
  snapshot: string[],
): Promise<PairRecoverResult> {
  return signer().pairRecoverGuardian(chainId, vault, snapshot);
}

export function pairForget(chainId: string, safe: string): Promise<PairForgetResult> {
  return signer().pairForget(chainId, safe);
}

export function pairAbandon(): Promise<PairStepResult> {
  return signer().pairAbandon();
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

export function restoreBackup(mode: InstallMode): Promise<RestoreResult> {
  return flows().restoreBackup(mode);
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
