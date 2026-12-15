import { useEffect, useState } from 'react';

import type { SupportedChain } from '../chains/chains';
import { readFees } from '../rpc/crossCheck';
import { useWallet } from '../wallet/context';
import { gasLimitFor, maxFeePerGas } from './fees';

export type FeeEstimate =
  { kind: 'loading' } | { kind: 'ready'; maxFee: bigint } | { kind: 'down' };

// A token transfer is estimated at a generous fixed gas until the exact estimate runs at review.
const tokenTransferGas = 100_000n;

/** A rough ceiling for the fee row and the Max button; the exact fee is fixed when reviewing. */
export function useFeeEstimate(
  chain: SupportedChain,
  isNative: boolean,
  /** Change it to ask again, for "Try again". */
  attempt = 0,
): FeeEstimate {
  const wallet = useWallet();
  const [estimate, setEstimate] = useState<FeeEstimate>({ kind: 'loading' });

  useEffect(() => {
    let live = true;
    setEstimate({ kind: 'loading' });
    const pair = wallet.access.signingPair(chain);
    if (pair === null) {
      setEstimate({ kind: 'down' });
      return;
    }
    void readFees(pair).then((fees) => {
      if (!live) return;
      if (fees.kind === 'unavailable' || fees.kind === 'single') {
        setEstimate({ kind: 'down' });
        return;
      }
      const gas = gasLimitFor({ nativeToPlainAddress: isNative, estimate: tokenTransferGas });
      setEstimate({
        kind: 'ready',
        maxFee: gas * maxFeePerGas(fees.value.baseFee, fees.value.priorityFee),
      });
    });
    return () => {
      live = false;
    };
  }, [chain, isNative, wallet, attempt]);

  return estimate;
}
