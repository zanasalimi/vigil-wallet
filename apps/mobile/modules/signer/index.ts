import { requireOptionalNativeModule } from 'expo';

/** A response signed natively with the development key, and how to verify it. */
export interface DevFixture {
  name: string;
  envelope: string;
  requestHash: string;
  chainId: string | null;
  minBlock: string | null;
}

// Everything below is the whole surface JavaScript has to the signer. It deals in opaque
// handles, display data and outcomes. No PIN, passphrase, recovery word, seed byte or key
// crosses it in either direction: PINs and words are typed and shown in native views, and a
// seed lives in native memory behind a handle until it is provisioned or discarded.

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

export type UnlockResult = { status: 'unlocked' } | { status: 'cancelled' };
export type BiometricEnrolResult = 'enrolled' | 'cancelled' | 'unavailable' | 'pin_rejected';
export type ChangePinResult = 'changed' | 'cancelled' | 'failed';
export type RecoveryPhraseResult = 'done' | 'cancelled' | 'failed';
export type EraseAuth = 'pin' | 'device';
export type EraseResult = 'erased' | 'cancelled';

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
}

export type SignResult =
  | { status: 'signed'; signature: string }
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

/** Whether a native flow finished, was closed by the user, or failed. */
export type DuressResult = 'set' | 'cancelled' | 'failed';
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
  isUnlocked(): boolean;
  biometricsEnrolled(): boolean;
  generateSeed(wordCount: 12 | 24): Promise<SeedHandle>;
  revealSeed(handle: SeedHandle): Promise<RevealResult>;
  checkSeed(handle: SeedHandle): Promise<SeedCheckResult>;
  pickSeed(): Promise<PickSeedResult>;
  discardSeed(handle: SeedHandle): Promise<void>;
  provision(handle: SeedHandle): Promise<ProvisionResult>;
  unlock(): Promise<UnlockResult>;
  lock(): Promise<void>;
  enrolBiometrics(): Promise<BiometricEnrolResult>;
  disableBiometrics(): Promise<void>;
  changePin(): Promise<ChangePinResult>;
  showRecoveryPhrase(): Promise<RecoveryPhraseResult>;
  address(index: number): Promise<string>;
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
  /** Milliseconds left of the current PIN lock-out, zero when there is none. */
  lockoutRemainingMs(): number;
  /** Native entry of the second PIN. Weak or equal PINs are refused inside the native view. */
  setDuress(): Promise<DuressResult>;
  /** Native password field, Rust strength check and KDF; keeps the sealed file in native memory. */
  sealBackup(): Promise<BackupSealResult>;
  /** Hands the sealed file to the platform share sheet or document picker. */
  exportBackup(): Promise<BackupExportResult>;
  /** Document picker, native password field and PIN creation; restores and unlocks. */
  restoreBackup(): Promise<RestoreResult>;
}

const native = requireOptionalNativeModule<SignerModule & Partial<FlowsModule>>('VigilSigner');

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
    native.setDuress === undefined ||
    native.sealBackup === undefined ||
    native.exportBackup === undefined ||
    native.restoreBackup === undefined
  ) {
    throw new SignerUnavailableError();
  }
  return native as FlowsModule;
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

export function disableBiometrics(): Promise<void> {
  return signer().disableBiometrics();
}

export function changePin(): Promise<ChangePinResult> {
  return signer().changePin();
}

export function showRecoveryPhrase(): Promise<RecoveryPhraseResult> {
  return signer().showRecoveryPhrase();
}

export function address(index: number): Promise<string> {
  return signer().address(index);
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

export function setDuress(): Promise<DuressResult> {
  return flows().setDuress();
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
