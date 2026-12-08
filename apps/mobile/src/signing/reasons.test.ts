import { copy } from '../copy/copy';
import { reasonLevel, reasonSummary, reasonText } from './reasons';

const registry = Object.keys(copy.reasons);

describe('reasons', () => {
  it('has copy for every registry code, with a title and a body', () => {
    for (const code of registry) {
      const text = reasonText(code);
      expect(text?.title.length).toBeGreaterThan(0);
      expect(text?.body.length).toBeGreaterThan(0);
    }
    expect(registry.length).toBeGreaterThan(60);
  });

  it.each([
    ['domain_unexpected_field', 'refused'],
    ['order_no_payment', 'red'],
    ['verifying_contract_lookalike', 'red'],
    ['overlay_detected', 'red'],
    ['implementation_changed', 'red'],
    ['contract_signature', 'caution'],
    ['intent_unsure', 'caution'],
    ['intent_changed', 'caution'],
    ['risk_incomplete', 'caution'],
    ['unknown_verifying_contract', 'caution'],
    ['clipboard_mismatch', 'caution'],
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
