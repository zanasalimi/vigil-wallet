import { failReasonOf, operationFailure, signingFailure } from './failures';

describe('failReasonOf', () => {
  it.each([
    ['owned_full', 'owned-full'],
    ['guarding_full', 'guarding-full'],
    ['already_paired', 'already-paired'],
    ['self_guarding', 'self-guarding'],
    ['same_key', 'self-guarding'],
    ['expired', 'expired'],
    ['no_matching_key', 'no-matching-key'],
    ['not_paired', 'not-paired'],
    ['bad_part', 'invalid'],
    ['malformed', 'invalid'],
    ['commit_mismatch', 'mismatch'],
    ['plan_mismatch', 'mismatch'],
    ['locked', 'unavailable'],
    ['not_available', 'unavailable'],
    ['internal', 'unknown'],
  ] as const)('maps %s to %s', (reason, expected) => {
    expect(failReasonOf(reason)).toBe(expected);
  });
});

describe('signingFailure', () => {
  it('treats a cancel and a block as the user not going ahead', () => {
    expect(signingFailure({ kind: 'cancelled' })).toBe('rejected');
    expect(signingFailure({ kind: 'blocked', reasons: ['x'] })).toBe('rejected');
  });
  it('treats a locked or missing signer as unavailable', () => {
    expect(signingFailure({ kind: 'locked' })).toBe('unavailable');
    expect(signingFailure({ kind: 'unavailable' })).toBe('unavailable');
  });
});

describe('operationFailure', () => {
  it('maps an unreachable network to offline and a refused estimate to unknown', () => {
    expect(operationFailure({ kind: 'unreachable' })).toBe('offline');
    expect(operationFailure({ kind: 'would-fail', reason: null })).toBe('unknown');
    expect(operationFailure({ kind: 'short-of-fee', shortfall: 1n })).toBe('unknown');
    expect(operationFailure({ kind: 'broadcast-failed', reason: 'unreachable' })).toBe('offline');
    expect(operationFailure({ kind: 'broadcast-failed', reason: 'slot-used' })).toBe('unknown');
    expect(operationFailure({ kind: 'cancelled' })).toBe('rejected');
    expect(operationFailure({ kind: 'sources-disagree' })).toBe('sources-disagree');
  });
});
