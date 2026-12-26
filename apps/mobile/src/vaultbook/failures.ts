import type { PairFailureReason } from '../../modules/signer';
import type { OperationResult } from '../vaults/operations';
import type { FailReason } from './types';

const reasons: Readonly<Partial<Record<PairFailureReason, FailReason>>> = {
  owned_full: 'owned-full',
  guarding_full: 'guarding-full',
  keys_exhausted: 'guarding-full',
  already_paired: 'already-paired',
  self_guarding: 'self-guarding',
  wallets_full: 'wallets-full',
  same_key: 'self-guarding',
  expired: 'expired',
  no_matching_key: 'no-matching-key',
  not_paired: 'not-paired',
  bad_frame: 'invalid',
  bad_part: 'invalid',
  too_large: 'invalid',
  incomplete: 'invalid',
  inconsistent: 'invalid',
  unknown_version: 'invalid',
  unknown_kind: 'invalid',
  malformed: 'invalid',
  trailing_data: 'invalid',
  bad_label: 'invalid',
  bad_name: 'invalid',
  bad_params: 'invalid',
  bad_signature: 'invalid',
  commit_mismatch: 'mismatch',
  plan_mismatch: 'mismatch',
  locked: 'unavailable',
  not_available: 'unavailable',
};

/** The sentence a signer failure ends in. Anything the table does not name is "unknown". */
export function failReasonOf(reason: PairFailureReason): FailReason {
  return reasons[reason] ?? 'unknown';
}

type Declined =
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' };

/** A signing sheet that did not sign. The sheet has already said why, so only the outcome matters. */
export function signingFailure(outcome: Declined): FailReason {
  return outcome.kind === 'cancelled' || outcome.kind === 'blocked' ? 'rejected' : 'unavailable';
}

export function operationFailure(result: Exclude<OperationResult, { kind: 'sent' }>): FailReason {
  switch (result.kind) {
    case 'cancelled':
    case 'blocked':
    case 'locked':
    case 'unavailable':
      return signingFailure(result);
    case 'unreachable':
      return 'offline';
    case 'sources-disagree':
      return 'sources-disagree';
    case 'broadcast-failed':
      return result.reason === 'unreachable' ? 'offline' : 'unknown';
    case 'would-fail':
    case 'short-of-fee':
      return 'unknown';
  }
}
