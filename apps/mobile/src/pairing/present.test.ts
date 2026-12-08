import type { PairFailureReason } from '../../modules/signer';
import { copy } from '../copy/copy';
import { failureCopy, showBody, stepTitle } from './present';

describe('pairing copy', () => {
  it.each([
    ['expired', copy.pairing.failed.expired],
    ['wrong_order', copy.pairing.failed.wrong],
    ['bad_part', copy.pairing.failed.wrong],
    ['bad_frame', copy.pairing.failed.wrong],
    ['incomplete', copy.pairing.failed.wrong],
    ['commit_mismatch', copy.pairing.failed.tampered],
    ['bad_signature', copy.pairing.failed.tampered],
    ['plan_mismatch', copy.pairing.failed.plan],
    ['vaults_full', copy.pairing.failed.full],
    ['same_key', copy.pairing.failed.same],
    ['locked', copy.pairing.failed.locked],
    ['internal', copy.pairing.failed.other],
    ['randomness', copy.pairing.failed.other],
  ] as [PairFailureReason, { title: string; body: string }][])(
    'explains %s in plain words',
    (reason, expected) => {
      expect(failureCopy(reason)).toEqual(expected);
    },
  );

  it('says what to do with the frames on screen at each step', () => {
    expect(showBody('commit')).toBe(copy.pairing.showCommitBody);
    expect(showBody('reply')).toBe(copy.pairing.showReplyBody);
    expect(showBody('reveal')).toBe(copy.pairing.showRevealBody);
  });

  it('names what the screen asks for at each step', () => {
    expect(stepTitle('main', { kind: 'show', step: 'commit', parts: [] })).toBe(
      copy.pairing.showCommitTitle,
    );
    expect(stepTitle('main', { kind: 'scan', step: 'reply', have: 0, total: 0 })).toBe(
      copy.pairing.scanReplyTitle,
    );
    expect(stepTitle('guardian', { kind: 'scan', step: 'commit', have: 0, total: 0 })).toBe(
      copy.pairing.scanCommitTitle,
    );
    expect(stepTitle('guardian', { kind: 'show', step: 'reply', parts: [] })).toBe(
      copy.pairing.showReplyTitle,
    );
    expect(stepTitle('main', { kind: 'show', step: 'reveal', parts: [] })).toBe(
      copy.pairing.showRevealTitle,
    );
    expect(stepTitle('guardian', { kind: 'scan', step: 'reveal', have: 0, total: 0 })).toBe(
      copy.pairing.scanRevealTitle,
    );
    expect(stepTitle('guardian', { kind: 'scan', step: 'plan', have: 0, total: 0 })).toBe(
      copy.pairing.scanPlanTitle,
    );
  });
});
