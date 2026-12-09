import { copy } from '../copy/copy';
import type { GuardianReleaseFailure } from '../guardian/release';
import type { ReleaseFailure } from './release';

/** Plain-language end of a release, from either phone. Every branch says what happened and that nothing went out unnoticed. */
export function releaseFailureText(reason: ReleaseFailure | GuardianReleaseFailure): string {
  const text = copy.release.failure;
  switch (reason) {
    case 'would-fail':
      return text.wouldFail;
    case 'short-of-fee':
      return text.shortOfFee;
    case 'wrong-vault':
      return text.wrongVault;
    case 'wrong-network':
      return text.wrongNetwork;
    case 'unavailable':
    case 'offline':
    case 'locked':
    case 'cancelled':
    case 'blocked':
    case 'mismatch':
    case 'stale':
    case 'expired':
    case 'tampered':
    case 'unreadable':
    case 'failed':
      return text[reason];
  }
}
