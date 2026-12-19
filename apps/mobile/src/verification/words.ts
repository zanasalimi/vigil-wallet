import type { Check } from './checks';

/** What the verifier's error tags mean to a person reading the page. */
const reasons: Readonly<Record<string, string>> = {
  BadSignature: 'Bad signature',
  UnknownKey: 'Unknown key',
  UnsupportedVersion: 'Unsupported version',
  BindingMismatch: 'Bound to another chain',
  StaleBlock: 'Stale block',
  ValidityTooLong: 'Validity too long',
  NotYetValid: 'Not valid yet',
  Expired: 'Expired',
  Malformed: 'Malformed',
  KeyExpired: 'Key expired',
  NoTrustAnchor: 'No pinned key',
};

export function reasonWords(tag: string): string {
  return reasons[tag] ?? 'Not accepted';
}

/** The line under a fixture's name, or null when the reason would only repeat the name. */
export function rowDetail(check: Check): string | null {
  if (check.outcome.kind === 'accepted') return 'Signed by the pinned key';
  const words = reasonWords(check.outcome.reason);
  return words.toLowerCase() === check.name.toLowerCase() ? null : words;
}

const numbers = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
];

export function summaryWords(checks: readonly Check[]): string {
  const accepted = checks.filter((check) => check.outcome.kind === 'accepted').length;
  const rest = checks.length - accepted;
  const head = `${String(accepted)} of ${String(checks.length)} accepted by the Rust verifier.`;
  if (rest === 0) return head;
  if (rest === 1) {
    return `${head} The other one is built to fail and is turned away for its own reason.`;
  }
  const count = numbers[rest] ?? String(rest);
  return `${head} The other ${count} are built to fail, and each is turned away for its own reason.`;
}
