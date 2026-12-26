import { fiatValueE18, formatFeeCeiling, formatFiat } from '../money/amount';

export interface NetworkFeeInput {
  /** The most the fee can come to, in the coin's smallest unit. */
  maxFee: bigint;
  symbol: string;
  /** Dollar price of the coin scaled by 1e18, or null when there is no usable price. */
  priceUsdE18: bigint | null;
  testnet?: boolean;
}

export interface NetworkFeeText {
  /** The line shown on the amount and checks screens, without the "Network fee" label. */
  headline: string;
  /** The exact ceiling, for the details block. */
  exact: string;
  /** The short value for a row that must keep it on one line beside its title. */
  row: string;
  /** The line under the short value on a review row, kept short enough for one line. */
  rowDetail: string;
  /** Both together, as the signing sheet writes them. */
  both: string;
}

/** Fiat leads and is approximate; the exact ceiling follows. Test coins have no fiat anywhere. */
export function networkFee(input: NetworkFeeInput): NetworkFeeText {
  const exact = `up to ${formatFeeCeiling(input.maxFee, 18)} ${input.symbol}`;
  if (input.testnet === true) {
    // Test coins have no price, so the same fixed figure is shown on every screen instead of a vague amount.
    const figure = `${formatFeeCeiling(input.maxFee, 18)} ${input.symbol}`;
    return { headline: figure, row: figure, exact, rowDetail: 'Test money', both: exact };
  }
  if (input.priceUsdE18 === null)
    return { headline: exact, row: exact, exact, rowDetail: exact, both: exact };
  const dollars = formatFiat(fiatValueE18(input.maxFee, 18, input.priceUsdE18));
  const headline = dollars.startsWith('<') ? `less than ${dollars.slice(2)}` : `about ${dollars}`;
  return { headline, row: headline, exact, rowDetail: exact, both: `${headline} (${exact})` };
}
