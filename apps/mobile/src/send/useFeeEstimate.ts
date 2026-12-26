import { useEffect, useState } from 'react';

import type { SupportedChain } from '../chains/chains';
import { readFees } from '../rpc/crossCheck';
import { settled, timerSleep } from '../rpc/settled';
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
  const key = `${String(chain.id)}:${isNative ? 'native' : 'token'}`;
  // The answer is kept with what it was asked for, so one for another network is never returned.
  const [answer, setAnswer] = useState<{ key: string; estimate: FeeEstimate }>({
    key,
    estimate: { kind: 'loading' },
  });

  useEffect(() => {
    let live = true;
    const setEstimate = (estimate: FeeEstimate) => {
      setAnswer({ key, estimate });
    };
    setEstimate({ kind: 'loading' });
    const pair = wallet.access.signingPair(chain);
    if (pair === null) {
      setEstimate({ kind: 'down' });
      return;
    }
    void settled(timerSleep, async () => {
      const read = await readFees(pair);
      // Nobody is waiting any more once the screen moved on, so there is no reason to ask again.
      return live && (read.kind === 'unavailable' || read.kind === 'single') ? null : read;
    }).then((fees) => {
      if (!live) return;
      if (fees === null || fees.kind === 'unavailable' || fees.kind === 'single') {
        setEstimate({ kind: 'down' });
        return;
      }
      const gas = gasLimitFor({
        nativeToPlainAddress: isNative,
        estimate: isNative ? 0n : tokenTransferGas,
      });
      setEstimate({
        kind: 'ready',
        maxFee: gas * maxFeePerGas(fees.value.baseFee, fees.value.priorityFee),
      });
    });
    return () => {
      live = false;
    };
  }, [chain, isNative, key, wallet, attempt]);

  return answer.key === key ? answer.estimate : { kind: 'loading' };
}
