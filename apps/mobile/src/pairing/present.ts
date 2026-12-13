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

const showTitles = {
  commit: copy.pairing.showCommitTitle,
  reply: copy.pairing.showReplyTitle,
  reveal: copy.pairing.showRevealTitle,
} as const;

const showBodies = {
  commit: copy.pairing.showCommitBody,
  reply: copy.pairing.showReplyBody,
  reveal: copy.pairing.showRevealBody,
} as const;

export function showBody(step: 'commit' | 'reply' | 'reveal'): string {
  return showBodies[step];
}

export function stepTitle(role: PairRole, state: PairingState): string {
  if (state.kind === 'show') return showTitles[state.step];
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
