import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { copy } from '../copy/copy';
import { reasonLevel, reasonSummary, reasonText } from './reasons';

const registry = Object.keys(copy.reasons);

// The core's registry is the one list of reason codes; the app must explain every one of them.
const coreRegistry = readFileSync(
  join(__dirname, '..', '..', '..', '..', 'crates', 'core', 'src', 'reason.rs'),
  'utf8',
);
const coreCodes = [
  ...coreRegistry.matchAll(/=> "([a-z0-9_]+)", (Refused|Red|Caution), (?:true|false);/gu),
].map((match) => ({ code: match[1] ?? '', level: (match[2] ?? '').toLowerCase() }));

describe('reasons', () => {
  it('has copy for every registry code, with a title and a body', () => {
    for (const code of registry) {
      const text = reasonText(code);
      expect(text?.title.length).toBeGreaterThan(0);
      expect(text?.body.length).toBeGreaterThan(0);
    }
    expect(registry.length).toBeGreaterThan(60);
  });

  it('has copy for every code in the core registry and none the core does not know', () => {
    expect(coreCodes.length).toBeGreaterThan(60);
    const missing = coreCodes.filter(({ code }) => reasonText(code) === null).map((c) => c.code);
    expect(missing).toEqual([]);
    const known = new Set(coreCodes.map((entry) => entry.code));
    expect(registry.filter((code) => !known.has(code))).toEqual([]);
  });

  it('agrees with the core on the level of every code', () => {
    for (const { code, level } of coreCodes) {
      expect([code, reasonLevel(code)]).toEqual([code, level]);
    }
  });

  it.each([
    ['domain_unexpected_field', 'refused'],
    ['order_no_payment', 'red'],
    ['verifying_contract_lookalike', 'red'],
    ['permit2_nonce_unverified', 'red'],
    ['overlay_detected', 'red'],
    ['implementation_changed', 'red'],
    ['contract_signature', 'caution'],
    ['intent_unsure', 'caution'],
    ['intent_changed', 'caution'],
    ['risk_incomplete', 'caution'],
    ['unknown_verifying_contract', 'caution'],
    ['clipboard_mismatch', 'caution'],
    ['safe_refund_params', 'refused'],
    ['vault_request_external', 'refused'],
    ['safe_not_paired', 'refused'],
    ['replacement_attempts', 'refused'],
    ['vault_wrong_chain', 'red'],
    ['delay_bypass', 'caution'],
    ['vault_state_unverified', 'caution'],
    ['guardian_topup_over_cap', 'caution'],
  ] as const)('puts %s at %s', (code, level) => {
    expect(reasonLevel(code)).toBe(level);
  });

  it('treats a code it does not know as the strictest level', () => {
    expect(reasonLevel('made_up_code')).toBe('refused');
    expect(reasonText('made_up_code')).toBeNull();
  });

  it('explains the most severe reason it can', () => {
    expect(reasonSummary(['intent_unsure', 'implementation_changed'])).toBe(
      copy.reasons.implementation_changed.body,
    );
    expect(reasonSummary(['made_up_code', 'intent_unsure'])).toBe(copy.reasons.intent_unsure.body);
  });

  it('says nothing when no reason can be explained', () => {
    expect(reasonSummary([])).toBeNull();
    expect(reasonSummary(['made_up_code'])).toBeNull();
  });
});
