import { networkFee } from '../send/feeText';
import { maxFeePerGas } from '../send/fees';

/**
 * The gas a revoke is budgeted at: an allowance reset costs about 46,000, and a token with a
 * heavier transfer hook still fits under this, so the price shown is a ceiling and not a hope.
 */
export const revokeGas = 65_000n;

export interface RevokeFeeInput {
  baseFee: bigint;
  priorityFee: bigint;
  /** Dollar price of the network's coin scaled by 1e18, or null when there is no usable price. */
  priceUsdE18: bigint | null;
}

/** "about $0.01" for the line that tells the person what one tap costs. */
export function revokeFeeText({ baseFee, priorityFee, priceUsdE18 }: RevokeFeeInput): string {
  return networkFee({
    maxFee: revokeGas * maxFeePerGas(baseFee, priorityFee),
    symbol: 'ETH',
    priceUsdE18,
  }).headline;
}
