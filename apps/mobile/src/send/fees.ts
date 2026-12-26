export interface FeeQuote {
  baseFee: bigint;
  priorityFee: bigint;
}

export interface FeePair {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

const nativeTransferGas = 21_000n;

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function larger(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

/** Twice the base fee leaves room for six full blocks of base-fee growth. */
export function maxFeePerGas(baseFee: bigint, priorityFee: bigint): bigint {
  return 2n * baseFee + priorityFee;
}

/**
 * A plain value transfer costs exactly what the node estimates for the current state, so it gets
 * no margin; 21,000 is only the floor, because creating an account costs more where state is
 * charged for. A call can take another path when the state moves, so it gets 20 percent more.
 */
export function gasLimitFor(input: { nativeToPlainAddress: boolean; estimate: bigint }): bigint {
  return input.nativeToPlainAddress
    ? larger(input.estimate, nativeTransferGas)
    : ceilDiv(input.estimate * 12n, 10n);
}

/** The layer-one data fee is only an estimate at signing time, so it carries a 25 percent margin. */
export function bufferL1Fee(l1Fee: bigint): bigint {
  return ceilDiv(l1Fee * 125n, 100n);
}

export function maxTotalFee(input: {
  gasLimit: bigint;
  maxFeePerGas: bigint;
  l1FeeBuffer: bigint;
}): bigint {
  return input.gasLimit * input.maxFeePerGas + input.l1FeeBuffer;
}

export function suggestedFees(quote: FeeQuote): FeePair {
  return {
    maxFeePerGas: maxFeePerGas(quote.baseFee, quote.priorityFee),
    maxPriorityFeePerGas: quote.priorityFee,
  };
}

export interface ReplacementOptions {
  /** The smallest bump nodes accept; it may stay below what the network asks right now. */
  slow: FeePair;
  fast: FeePair;
  fastest: FeePair;
  /** The fast option already costs more than five times what the network needs. */
  blocked: boolean;
}

/** Same-slot replacement fees. Nodes demand at least a 10 percent bump; Fast uses 12.5. */
export function replacementOptions(old: FeePair, quote: FeeQuote): ReplacementOptions {
  const suggested = suggestedFees(quote);
  const high = suggestedFees({ baseFee: quote.baseFee, priorityFee: quote.priorityFee * 2n });
  const bump = (fees: FeePair, numerator: bigint, denominator: bigint, floor: FeePair): FeePair => {
    const maxFee = larger(floor.maxFeePerGas, ceilDiv(fees.maxFeePerGas * numerator, denominator));
    const tip = larger(
      floor.maxPriorityFeePerGas,
      ceilDiv(fees.maxPriorityFeePerGas * numerator, denominator),
    );
    return { maxFeePerGas: maxFee, maxPriorityFeePerGas: tip > maxFee ? maxFee : tip };
  };
  const slow = bump(old, 111n, 100n, { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n });
  const fast = bump(old, 1125n, 1000n, suggested);
  const fastest = bump(old, 3n, 2n, high);
  return { slow, fast, fastest, blocked: fast.maxFeePerGas > 5n * suggested.maxFeePerGas };
}
