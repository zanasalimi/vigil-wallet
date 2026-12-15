import type { FailReason, Outcome, VaultsSnapshot } from './types';

/**
 * Everything the vault screens ask of the wallet, in one place. Screens never call the signer
 * or the core; the adapter implements this and tests supply a fake. Amounts are wei as bigint.
 */

export type DelayHours = 24 | 48;

export interface Prerequisites {
  backedUp: boolean;
  /** Wei still missing to pay the creation fee; 0n when there is enough. */
  feeShortfall: bigint;
}

export type SetupStep = 'creating' | 'confirming';

export type PairingKind = 'owner' | 'guardian' | 'replace';

export type PairingState =
  /** Owner side: the invite QR is on screen. */
  | { step: 'invite'; frame: number; frames: number; qr: string; secondsLeft: number }
  /** Guardian side: the camera is looking for the invite. */
  | { step: 'scan'; frame: number; frames: number }
  /** Guardian side: the invite was read; the person decides whether to join. */
  | { step: 'invitation'; ownerName: string; vaultName: string; hours: DelayHours }
  | { step: 'compare'; code: string; peerName: string; own: boolean; peer: boolean }
  | { step: 'confirm' }
  | { step: 'done'; peerName: string }
  | { step: 'stopped'; reason: 'mismatch' | 'declined' | 'lost' | FailReason };

export interface PairingFlow {
  state(): PairingState;
  subscribe(listener: () => void): () => void;
  /** Guardian side: one scanned or pasted frame. */
  feed(text: string): 'taken' | 'invalid' | 'expired';
  /** Guardian side: join after reading the invitation. */
  accept(): void;
  decline(): void;
  matches(): void;
  /** The held confirmation once both phones agreed. */
  confirm(): void;
  mismatch(): void;
  cancel(): void;
}

export type PairingInput =
  | { kind: 'owner'; ownerName: string; vaultName: string; hours: DelayHours }
  | { kind: 'guardian' }
  | { kind: 'replace'; vaultId: string; ownerName: string };

export interface WithdrawQuote {
  feeWei: bigint;
  hours: DelayHours;
  /** Unix seconds the withdrawal can go through. */
  readyAt: number;
  /** The guardian has to answer a scanned frame before this one starts. */
  needsGuardianFrame: boolean;
}

export type TopUpTarget =
  { kind: 'vault'; vaultId: string } | { kind: 'guardian'; vaultId: string };

export interface TopUpPlan {
  /** Wei this phone's wallet holds on the vault network. */
  have: bigint;
  /** Wei still needed. */
  need: bigint;
  /** The most the core lets one top up send; above it the sheet cautions. */
  cap: bigint;
  /** Wei left on the guardian account that could be returned. */
  leftover: bigint;
}

export interface StopRequest {
  vaultId: string;
  /** The withdrawal to stop, or every one waiting. */
  target: { nonce: bigint } | 'all';
}

export type StopStep = 'adding-fees' | 'signing' | 'sending';

export interface ReleaseRequest {
  ownerName: string;
  vaultName: string;
  value: bigint;
  to: string;
  /** Unix seconds after which the owner's request no longer works. */
  expiresAt: number;
}

export interface HandoverCode {
  qr: string;
  words: readonly string[];
  /** Unix seconds. */
  expiresAt: number;
}

export interface RecoveryCandidate {
  id: string;
  role: 'owner' | 'guardian';
  name: string;
  network: string;
}

export type GuardianWordsResult = 'checked' | 'done' | 'cancelled' | 'failed';

export interface VaultsService {
  snapshot(): Promise<Outcome<VaultsSnapshot>>;
  /** Fires after a periodic check changed anything; screens re-read the snapshot. */
  subscribe(listener: () => void): () => void;
  prerequisites(): Promise<Prerequisites>;
  createVault(
    input: { name: string; hours: DelayHours },
    onStep: (step: SetupStep) => void,
  ): Promise<Outcome<void>>;
  /** Keeps going from a setup that was signed and not yet confirmed. */
  continueSetup(onStep: (step: SetupStep) => void): Promise<Outcome<void>>;

  startPairing(input: PairingInput): PairingFlow;

  /** Sends a queued withdrawal that has waited long enough. Never retried on its own. */
  executeQueued(vaultId: string, nonce: bigint): Promise<Outcome<void>>;
  quoteWithdraw(vaultId: string, value: bigint, to: string): Promise<Outcome<WithdrawQuote>>;
  startWithdraw(vaultId: string, value: bigint, to: string): Promise<Outcome<{ readyAt: number }>>;

  topUpPlan(target: TopUpTarget): Promise<Outcome<TopUpPlan>>;
  topUp(target: TopUpTarget, value: bigint): Promise<Outcome<void>>;
  returnLeftover(vaultId: string): Promise<Outcome<void>>;

  stop(request: StopRequest, onStep: (step: StopStep) => void): Promise<Outcome<void>>;
  stopGuarding(vaultId: string): Promise<Outcome<void>>;
  /** Removes a vault whose owner replaced this phone as guardian. */
  removeReplaced(vaultId: string): Promise<Outcome<void>>;

  verifyReleaseRequest(frame: string): Promise<Outcome<ReleaseRequest>>;
  /** Signs the answer and returns the frames to show the owner's phone. */
  approveRelease(): Promise<Outcome<readonly string[]>>;
  declineRelease(): void;

  handoverCode(vaultId: string): Promise<Outcome<HandoverCode>>;

  guardianWords(): Promise<GuardianWordsResult>;
  /** True when the guardian words have already passed the check on this persona. */
  guardianWordsChecked(): Promise<boolean>;
  restoreNeedsWords(): Promise<boolean>;
  restoreGuardianWords(): Promise<'restored' | 'cancelled' | 'guarding-active' | 'failed'>;
  restoreVault(frame: string): Promise<Outcome<{ ownerName: string }>>;

  runMigration(): Promise<Outcome<void>>;
  /** Backups the migration still asks for. */
  migrationBackups(): Promise<{ wallet: boolean; guardian: boolean }>;

  discoverVaults(): Promise<Outcome<readonly RecoveryCandidate[]>>;
  /** Opens the native confirmation window; a tap in the app never confirms a vault. */
  verifyCandidate(id: string): Promise<Outcome<void>>;
  dismissCandidate(id: string): void;

  selectedSegment(): 'owned' | 'guarded';
  selectSegment(segment: 'owned' | 'guarded'): void;
}
