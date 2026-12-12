import type { IntentAssetInput, IntentInput } from '../../modules/signer';
import { parseRecipient } from '../address/address';
import { parseUnits } from '../money/amount';

/** A choice in the asset picker. The key is local to the card. */
export interface IntentAsset {
  key: string;
  symbol: string;
  decimals: number;
  ref: IntentAssetInput;
}

export type IntentKind = IntentInput['kind'];

export const intentChips: readonly { kind: IntentKind; label: string }[] = [
  { kind: 'send', label: 'Send' },
  { kind: 'swap', label: 'Swap' },
  { kind: 'approve', label: 'Approve' },
  { kind: 'sign_in', label: 'Sign in' },
  { kind: 'not_sure', label: 'Not sure' },
];

/** What the user has typed so far. Never filled in from the request itself. */
export type IntentDraft =
  | { kind: 'send'; asset: string; recipient: string; amount: string }
  | { kind: 'swap'; sell: string; sellAmount: string; buy: string; buyMin: string }
  | { kind: 'approve'; asset: string; amount: string }
  | { kind: 'sign_in' }
  | { kind: 'not_sure' };

export type IntentFieldError = 'invalid' | 'too-many-decimals' | 'missing' | 'same-asset';
export type IntentErrors = Partial<
  Record<'asset' | 'recipient' | 'amount' | 'sellAmount' | 'buy' | 'buyMin', IntentFieldError>
>;

export type IntentBuild = { ok: true; intent: IntentInput } | { ok: false; errors: IntentErrors };

type Amount = { ok: true; value: bigint } | { ok: false; error: IntentFieldError };

function amountOf(text: string, decimals: number, optional: boolean): Amount | 'empty' {
  const cleaned = text.replaceAll(',', '').trim();
  if (cleaned === '') return optional ? 'empty' : { ok: false, error: 'invalid' };
  const parsed = parseUnits(cleaned, decimals);
  if (!parsed.ok) {
    return { ok: false, error: parsed.reason === 'too-many-decimals' ? parsed.reason : 'invalid' };
  }
  return parsed.value === 0n && !optional
    ? { ok: false, error: 'invalid' }
    : { ok: true, value: parsed.value };
}

/**
 * Turns the typed answer into the intent the core compares. Amounts are exact base units, and
 * nothing here reads the transaction, so picking a matching answer proves something.
 */
export function buildIntent(draft: IntentDraft, assets: readonly IntentAsset[]): IntentBuild {
  const find = (key: string) => assets.find((asset) => asset.key === key);
  const errors: IntentErrors = {};

  switch (draft.kind) {
    case 'sign_in':
    case 'not_sure':
      return { ok: true, intent: { kind: draft.kind } };

    case 'send': {
      const asset = find(draft.asset);
      if (asset === undefined) errors.asset = 'missing';
      const recipient = parseRecipient(draft.recipient);
      const valid = recipient.kind === 'address';
      if (!valid) errors.recipient = 'invalid';
      const amount = asset === undefined ? null : amountOf(draft.amount, asset.decimals, false);
      if (amount !== null && amount !== 'empty' && !amount.ok) errors.amount = amount.error;
      if (
        asset === undefined ||
        recipient.kind !== 'address' ||
        amount === null ||
        amount === 'empty' ||
        !amount.ok
      ) {
        return { ok: false, errors };
      }
      return {
        ok: true,
        intent: {
          kind: 'send',
          asset: asset.ref,
          recipient: recipient.address,
          amount: amount.value.toString(),
        },
      };
    }

    case 'swap': {
      const sell = find(draft.sell);
      const buy = find(draft.buy);
      if (sell === undefined) errors.asset = 'missing';
      if (buy === undefined) errors.buy = 'missing';
      else if (buy.key === draft.sell) errors.buy = 'same-asset';
      const sellAmount =
        sell === undefined ? null : amountOf(draft.sellAmount, sell.decimals, false);
      if (sellAmount !== null && sellAmount !== 'empty' && !sellAmount.ok) {
        errors.sellAmount = sellAmount.error;
      }
      const buyMin = buy === undefined ? null : amountOf(draft.buyMin, buy.decimals, true);
      if (buyMin !== null && buyMin !== 'empty' && !buyMin.ok) errors.buyMin = buyMin.error;
      if (
        Object.keys(errors).length > 0 ||
        sell === undefined ||
        buy === undefined ||
        sellAmount === null ||
        sellAmount === 'empty' ||
        !sellAmount.ok ||
        (buyMin !== null && buyMin !== 'empty' && !buyMin.ok)
      ) {
        return { ok: false, errors };
      }
      return {
        ok: true,
        intent: {
          kind: 'swap',
          sell: sell.ref,
          sellAmount: sellAmount.value.toString(),
          buy: buy.ref,
          buyMin: buyMin === null || buyMin === 'empty' ? null : buyMin.value.toString(),
        },
      };
    }

    case 'approve': {
      const asset = find(draft.asset);
      if (asset === undefined) return { ok: false, errors: { asset: 'missing' } };
      const amount = amountOf(draft.amount, asset.decimals, true);
      if (amount !== 'empty' && !amount.ok) return { ok: false, errors: { amount: amount.error } };
      return {
        ok: true,
        intent: {
          kind: 'approve',
          asset: asset.ref,
          amount: amount === 'empty' ? null : amount.value.toString(),
        },
      };
    }
  }
}
