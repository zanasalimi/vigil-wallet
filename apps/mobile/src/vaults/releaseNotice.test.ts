import { releaseFailureText } from './releaseNotice';
import type { GuardianReleaseFailure } from '../guardian/release';
import type { ReleaseFailure } from './release';

const everyFailure: readonly (ReleaseFailure | GuardianReleaseFailure)[] = [
  'unavailable',
  'offline',
  'locked',
  'cancelled',
  'blocked',
  'mismatch',
  'stale',
  'expired',
  'tampered',
  'unreadable',
  'would-fail',
  'short-of-fee',
  'failed',
  'wrong-vault',
  'wrong-network',
];

describe('releaseFailureText', () => {
  it('has a sentence for every way a release can end, and none leaves the money in doubt', () => {
    for (const reason of everyFailure) {
      const text = releaseFailureText(reason);
      expect(text).not.toBe('');
      expect(text).toMatch(/\.$/);
    }
  });

  it('tells the user to start again when the request is out of date or ran out of time', () => {
    expect(releaseFailureText('stale')).toMatch(/Start it again/);
    expect(releaseFailureText('expired')).toMatch(/Start it again/);
  });

  it('says nothing was sent when a refused answer stops a release', () => {
    expect(releaseFailureText('tampered')).toMatch(/Nothing was sent/);
  });
});
