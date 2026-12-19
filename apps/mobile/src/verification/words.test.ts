import type { Check } from './checks';
import { reasonWords, rowDetail, summaryWords } from './words';

describe('reasonWords', () => {
  it.each([
    ['BadSignature', 'Bad signature'],
    ['UnknownKey', 'Unknown key'],
    ['UnsupportedVersion', 'Unsupported version'],
    ['BindingMismatch', 'Bound to another chain'],
    ['StaleBlock', 'Stale block'],
    ['ValidityTooLong', 'Validity too long'],
    ['NotYetValid', 'Not valid yet'],
    ['Expired', 'Expired'],
    ['Malformed', 'Malformed'],
  ])('says %s in words', (tag, words) => {
    expect(reasonWords(tag)).toBe(words);
  });

  it('never shows a tag it does not know as code', () => {
    expect(reasonWords('SomethingNew')).toBe('Not accepted');
  });
});

describe('rowDetail', () => {
  it('names the pinned key for an accepted response', () => {
    expect(rowDetail({ name: 'Valid response', outcome: { kind: 'accepted' } })).toBe(
      'Signed by the pinned key',
    );
  });

  it('gives the reason for a rejected one', () => {
    expect(
      rowDetail({ name: 'Tampered body', outcome: { kind: 'rejected', reason: 'BadSignature' } }),
    ).toBe('Bad signature');
  });

  it('drops a reason that only repeats the name', () => {
    expect(
      rowDetail({ name: 'Expired', outcome: { kind: 'rejected', reason: 'Expired' } }),
    ).toBeNull();
  });
});

describe('summaryWords', () => {
  const check = (accepted: boolean): Check => ({
    name: 'x',
    outcome: accepted ? { kind: 'accepted' } : { kind: 'rejected', reason: 'Expired' },
  });

  it('counts the others in words when the rest are built to fail', () => {
    const checks = [check(true), ...Array.from({ length: 10 }, () => check(false))];
    expect(summaryWords(checks)).toBe(
      '1 of 11 accepted by the Rust verifier. The other ten are built to fail, and each is turned away for its own reason.',
    );
  });

  it('says nothing about the rest when all were accepted', () => {
    expect(summaryWords([check(true), check(true)])).toBe('2 of 2 accepted by the Rust verifier.');
  });

  it('uses the singular for one other', () => {
    expect(summaryWords([check(true), check(false)])).toBe(
      '1 of 2 accepted by the Rust verifier. The other one is built to fail and is turned away for its own reason.',
    );
  });
});
