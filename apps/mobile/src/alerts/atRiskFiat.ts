import { fiatValueE18, formatFiat } from '../money/amount';
import { freshnessOf, priceFor, type PriceSnapshot } from '../prices/prices';
import type { NetworkMode } from '../chains/chains';

export interface AtRiskFiatInput {
  exposed: bigint | null;
  decimals: number | null;
  chainId: number;
  token: string;
  prices: PriceSnapshot | null;
  mode: NetworkMode;
  nowMs: number;
}

/** The dollar value of what is at risk, or null when there is no price to trust (always on testnets). */
export function atRiskFiat(input: AtRiskFiatInput): string | null {
  const { exposed, decimals, prices } = input;
  if (input.mode !== 'mainnet' || prices === null || exposed === null || decimals === null) {
    return null;
  }
  if (freshnessOf(prices.asOfMs, input.nowMs) === 'unavailable') return null;
  const price = priceFor(prices, input.chainId, input.token);
  return price === undefined ? null : formatFiat(fiatValueE18(exposed, decimals, price.usdE18));
}
