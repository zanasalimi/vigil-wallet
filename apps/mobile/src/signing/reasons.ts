import { copy } from '../copy/copy';

export type ReasonLevel = 'refused' | 'red' | 'caution';

/** The levels in the reason registry. Wire names are never renamed, so this list only grows. */
const refused = [
  'eth_sign_unsupported',
  'binary_message',
  'hash_shaped_message',
  'empty_message',
  'unsupported_typed_data',
  'domain_chain_mismatch',
  'domain_incomplete',
  'domain_unexpected_field',
  'chain_id_mismatch',
  'unknown_chain',
  'pre_eip155',
  'eip7702_not_allowed',
  'unsupported_transaction_type',
  'safe_delegatecall',
  'malformed_input',
  'input_too_large',
  'typed_data_disabled',
  'invalid_uri',
  'scheme_not_allowed',
  'request_expired',
  'reserved_name',
  'safe_refund_params',
  'vault_request_external',
  'safe_not_paired',
  'replacement_attempts',
] as const;
const red = [
  'spender_is_eoa',
  'hidden_transfer',
  'order_no_payment',
  'verifying_contract_lookalike',
  'safe_admin_call',
  'delay_config_change',
  'fee_absurd',
  'gas_limit_absurd',
  'nested_too_deep',
  'non_canonical_calldata',
  'overlay_detected',
  'implementation_changed',
  'intent_mismatch',
  'phishing_domain',
  'phishing_address',
  'hack_flag_red',
  'too_many_parties',
  'permit2_nonce_unverified',
  'vault_wrong_chain',
] as const;
const caution = [
  'unlimited_approval',
  'far_expiry',
  'approval_for_all',
  'no_slippage_protection',
  'recipient_not_sender',
  'offchain_order',
  'contract_signature',
  'intent_unsure',
  'qr_function_call',
  'unknown_calldata',
  'contract_creation',
  'unknown_verifying_contract',
  'eip7702_delegation',
  'eip7702_any_chain',
  'unverified_contract',
  'unknown_token_outflow',
  'spender_unknown',
  'spender_young',
  'upgradeable_contract',
  'env_opcode_on_value_path',
  'hack_flag_caution',
  'risk_incomplete',
  'address_lookalike',
  'clipboard_mismatch',
  'control_characters',
  'url_in_text',
  'idn_domain',
  'token_symbol_mismatch',
  'recipient_name_changed',
  'recipient_is_contract',
  'recipient_delegated',
  'sources_disagree',
  'replaces_pending',
  'dapp_domain_unconfirmed',
  'intent_changed',
  'contract_call',
  'personal_message',
  'delta_mismatch',
  'verdict_unavailable',
  'simulation_failed',
  'simulation_reverted',
  'delay_bypass',
  'vault_state_unverified',
  'guardian_topup_over_cap',
] as const;

const levelByCode = new Map<string, ReasonLevel>([
  ...refused.map((code): [string, ReasonLevel] => [code, 'refused']),
  ...red.map((code): [string, ReasonLevel] => [code, 'red']),
  ...caution.map((code): [string, ReasonLevel] => [code, 'caution']),
]);

const severity: Readonly<Record<ReasonLevel, number>> = { refused: 0, red: 1, caution: 2 };

export interface ReasonText {
  title: string;
  body: string;
}

/** An unknown code is treated as the strictest level: doubt makes signing harder, never easier. */
export function reasonLevel(code: string): ReasonLevel {
  return levelByCode.get(code) ?? 'refused';
}

export function reasonText(code: string): ReasonText | null {
  const known: Readonly<Record<string, ReasonText>> = copy.reasons;
  return known[code] ?? null;
}

/** The plain-language sentence for the most severe reason Vigil can explain, or null. */
export function reasonSummary(codes: readonly string[]): string | null {
  const ranked = codes
    .filter((code) => reasonText(code) !== null)
    .sort((a, b) => severity[reasonLevel(a)] - severity[reasonLevel(b)]);
  const first = ranked[0];
  return first === undefined ? null : (reasonText(first)?.body ?? null);
}
