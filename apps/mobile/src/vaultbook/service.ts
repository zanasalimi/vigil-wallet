import type { WalletId } from '../signing/signer';
import type { FailReason, Outcome, VaultsSnapshot } from './types';

/**
 * Everything the vault screens ask of the wallet, in one place. Screens never call the signer
 * or the core; the adapter implements this and tests supply a fake. Amounts are wei as bigint.
 */

export type DelayHours = 24 | 48;

export interface Prerequisites {
  backedUp: boolean;
  /** Wei still missing to pay the creation fee; 0n when there is enough, null when it could not be checked. */
  feeShortfall: bigint | null;
  /** The wallet the vault would be made from and its fee paid by; null when none is free. */
  owner: WalletId | null;
}

export type SetupStep = 'creating' | 'confirming';

export type PairingKind = 'owner' | 'guardian' | 'replace';

/**
 * The four frames of a pairing, in the order the two phones show them. A replacement adds the request the
 * old guardian approves (`release`) and the approval that comes back (`answer`) in place of the plan.
 */
export type PairingFrame = 'invite' | 'reply' | 'reveal' | 'plan' | 'release' | 'answer';

/** What this phone shows: the approval comes back from the other phone, never from here. */
export type ShownFrame = Exclude<PairingFrame, 'answer'>;

/** What this phone reads: the request goes out from here, so it is never read here. */
export type ScannedFrame = Exclude<PairingFrame, 'release'>;

export type PairingState =
  | { step: 'preparing' }
  /** One of this phone's frames is on screen for the other phone to read. */
  | { step: 'show'; frame: ShownFrame; parts: readonly string[]; expiresAt: number }
  /** This phone is reading the other phone's frame; `have` of `frames` parts are in. */
  | {
      step: 'scan';
      frame: ScannedFrame;
      have: number;
      frames: number;
      /** The last scan was not what this step needs, so it is asked for again. */
      problem?: FailReason;
      /** Unix seconds after which nothing read here counts. Absent where the reader checks itself. */
      expiresAt?: number;
    }
  /** The six digits are in the signer's own window. They never reach this screen. */
  | { step: 'compare' }
  /** Owner side: the vault is created once the person holds to confirm. */
  | { step: 'confirm'; busy: boolean }
  /** Replace: the old guardian approved and the request is being checked, sent and confirmed. */
  | { step: 'replacing' }
  /** `vaultId` is set on a replacement: the vault now lives under the new guardian's pairing. */
  | { step: 'done'; peerName: string; vaultId?: string }
  | { step: 'stopped'; reason: 'mismatch' | 'lost' | FailReason };

export interface PairingFlow {
  state(): PairingState;
  subscribe(listener: () => void): () => void;
  /** One scanned or pasted frame part. */
  feed(text: string): 'taken' | 'invalid' | 'expired';
  /** The other phone has read what this one shows; move on. */
  next(): void;
  /** The held confirmation that creates the vault. */
  confirm(): void;
  cancel(): void;
}

export type PairingInput =
  | { kind: 'owner'; ownerName: string; vaultName: string; hours: DelayHours; owner?: WalletId }
  | { kind: 'guardian' }
  | { kind: 'replace'; vaultId: string; ownerName: string };

export interface WithdrawQuote {
  feeWei: bigint;
  hours: DelayHours;
  /** Unix seconds the withdrawal can go through. */
  readyAt: number;
  /** True only when the server simulated the queued call and answered; anything else is unchecked. */
  simulated: boolean;
}

export type TopUpTarget =
  { kind: 'vault'; vaultId: string } | { kind: 'guardian'; vaultId: string; payer?: WalletId };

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

/** What the owner's request asks this guardian to approve: a payment, or a new guardian in its place. */
export type ReleaseRequest =
  | {
      kind: 'payment';
      ownerName: string;
      vaultName: string;
      value: bigint;
      to: string;
      /** Unix seconds after which the owner's request no longer works. */
      expiresAt: number;
    }
  | {
      kind: 'replacement';
      ownerName: string;
      vaultName: string;
      /** Unix seconds after which the owner's request no longer works. */
      expiresAt: number;
    };

export interface HandoverCode {
  /** The text parts of the frame the new guardian's phone reads. */
  parts: readonly string[];
  /** Unix seconds until which this phone keeps showing it. */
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
  /** Signs the release and returns the request the guardian's phone reads. */
  startEarlyRelease(
    vaultId: string,
    value: bigint,
    to: string,
  ): Promise<Outcome<{ parts: readonly string[]; expiresAt: number }>>;
  /** Takes the guardian's answer and, if it is for exactly that request, sends the release. */
  finishEarlyRelease(parts: readonly string[]): Promise<Outcome<void>>;

  topUpPlan(target: TopUpTarget): Promise<Outcome<TopUpPlan>>;
  topUp(target: TopUpTarget, value: bigint): Promise<Outcome<void>>;
  returnLeftover(vaultId: string): Promise<Outcome<void>>;

  stop(request: StopRequest, onStep: (step: StopStep) => void): Promise<Outcome<void>>;
  stopGuarding(vaultId: string): Promise<Outcome<void>>;
  /** Removes a vault whose owner replaced this phone as guardian. */
  removeReplaced(vaultId: string): Promise<Outcome<void>>;

  /** The parts of the owner's request as they were scanned or pasted. */
  verifyReleaseRequest(parts: readonly string[]): Promise<Outcome<ReleaseRequest>>;
  /** Signs the answer and returns the frames to show the owner's phone. */
  approveRelease(): Promise<Outcome<readonly string[]>>;
  declineRelease(): void;

  handoverCode(vaultId: string): Promise<Outcome<HandoverCode>>;

  guardianWords(): Promise<GuardianWordsResult>;
  /** True when the guardian words have already passed the check on this persona. */
  guardianWordsChecked(): Promise<boolean>;
  restoreNeedsWords(): Promise<boolean>;
  restoreGuardianWords(): Promise<'restored' | 'cancelled' | 'guarding-active' | 'failed'>;
  restoreVault(parts: readonly string[]): Promise<Outcome<{ ownerName: string }>>;

  runMigration(): Promise<Outcome<void>>;
  /** Backups the migration still asks for. */
  migrationBackups(): Promise<{ wallet: boolean; guardian: boolean }>;

  discoverVaults(): Promise<Outcome<readonly RecoveryCandidate[]>>;
  /** Looks for one vault by its public address; keeps it only if this wallet's keys are on it. */
  addVaultByAddress(safe: string): Promise<Outcome<readonly RecoveryCandidate[]>>;
  /** Opens the native confirmation window; a tap in the app never confirms a vault. */
  verifyCandidate(id: string): Promise<Outcome<void>>;
  dismissCandidate(id: string): void;

  selectedSegment(): 'owned' | 'guarded';
  selectSegment(segment: 'owned' | 'guarded'): void;
}
