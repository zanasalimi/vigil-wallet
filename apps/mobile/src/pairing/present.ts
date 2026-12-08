import type { PairFailureReason, PairRole } from '../../modules/signer';
import { copy } from '../copy/copy';
import type { PairingState } from './controller';

export function failureCopy(reason: PairFailureReason): { title: string; body: string } {
  const failed = copy.pairing.failed;
  switch (reason) {
    case 'expired':
      return failed.expired;
    case 'wrong_order':
    case 'bad_part':
    case 'bad_frame':
    case 'incomplete':
    case 'inconsistent':
    case 'unknown_version':
    case 'unknown_kind':
    case 'malformed':
    case 'trailing_data':
    case 'too_large':
      return failed.wrong;
    case 'commit_mismatch':
    case 'bad_signature':
      return failed.tampered;
    case 'plan_mismatch':
      return failed.plan;
    case 'vaults_full':
      return failed.full;
    case 'same_key':
      return failed.same;
    case 'locked':
      return failed.locked;
    case 'bad_label':
    case 'bad_params':
    case 'failed':
    case 'internal':
    case 'not_available':
    case 'randomness':
      return failed.other;
  }
}

/** Two groups of three read faster and are harder to mix up when two people compare them. */
export function groupDigits(digits: string): string {
  return digits.length === 6 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
}

export function stepTitle(role: PairRole, state: PairingState): string {
  if (state.kind === 'show') {
    return state.step === 'commit' ? copy.pairing.showCommitTitle : copy.pairing.showReplyTitle;
  }
  if (state.kind === 'scan') {
    switch (state.step) {
      case 'reply':
        return copy.pairing.scanReplyTitle;
      case 'commit':
        return copy.pairing.scanCommitTitle;
      case 'reveal':
        return copy.pairing.scanRevealTitle;
      case 'plan':
        return copy.pairing.scanPlanTitle;
    }
  }
  return role === 'main' ? copy.pairing.ownerTitle : copy.pairing.guardianTitle;
}
