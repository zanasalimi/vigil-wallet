import { balancePlaces, parseUnits } from '../money/amount';

export type AmountState =
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'too-many-decimals'; places: number }
  | { kind: 'zero' }
  | { kind: 'over-balance' }
  /** The native balance cannot cover the fee, or the fee plus a native amount. */
  | { kind: 'fee-shortfall'; missing: bigint }
  | { kind: 'ok'; value: bigint };

export interface AmountInput {
  text: string;
  decimals: number;
  /** Balance of the asset being sent. */
  balance: bigint;
  nativeBalance: bigint;
  /** Largest possible network fee in wei, including any layer-one data fee. */
  maxFee: bigint;
  isNative: boolean;
}

export function validateAmount(input: AmountInput): AmountState {
  if (input.text.trim() === '') return { kind: 'empty' };
  const parsed = parseUnits(input.text, input.decimals);
  if (!parsed.ok) {
    return parsed.reason === 'too-many-decimals'
      ? { kind: 'too-many-decimals', places: input.decimals }
      : { kind: 'invalid' };
  }
  if (parsed.value === 0n) return { kind: 'zero' };
  if (parsed.value > input.balance) return { kind: 'over-balance' };
  const needed = (input.isNative ? parsed.value : 0n) + input.maxFee;
  if (input.nativeBalance < needed) {
    return { kind: 'fee-shortfall', missing: needed - input.nativeBalance };
  }
  return { kind: 'ok', value: parsed.value };
}

export type MaxState = { kind: 'ok'; value: bigint } | { kind: 'no-fee-cover' };

/** The most that can be sent: a native balance keeps back the fee, a token balance does not. */
export function maxSendable(input: {
  isNative: boolean;
  balance: bigint;
  maxFee: bigint;
}): MaxState {
  if (!input.isNative) return { kind: 'ok', value: input.balance };
  const value = input.balance - input.maxFee;
  return value > 0n ? { kind: 'ok', value } : { kind: 'no-fee-cover' };
}

export type PresetPercent = 25n | 50n | 100n;

/**
 * The text a quick amount types into the pad: a share of what can be sent, cut down (never up) to
 * the places a balance shows, so the pad never holds digits the balance line does not. Null when a
 * native balance cannot cover the fee, since no share of it can be sent.
 */
export function presetAmountText(input: {
  percent: PresetPercent;
  balance: bigint;
  decimals: number;
  symbol: string;
  isNative: boolean;
  maxFee: bigint;
}): string | null {
  const spendable = maxSendable(input);
  if (spendable.kind === 'no-fee-cover') return null;
  const share = (spendable.value * input.percent) / 100n;
  const places = Math.min(input.decimals, balancePlaces(input.symbol));
  const unit = 10n ** BigInt(input.decimals - places);
  const shown = share / unit;
  const scale = 10n ** BigInt(places);
  const whole = (shown / scale).toString();
  if (places === 0) return whole;
  return `${whole}.${(shown % scale).toString().padStart(places, '0')}`;
}
