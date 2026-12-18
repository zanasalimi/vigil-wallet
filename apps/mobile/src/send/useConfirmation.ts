import { useEffect, useRef, useState } from 'react';
import type { Hex } from 'viem';

import type { ReceiptInfo } from '../rpc/reader';

export interface Confirmation {
  /** A transaction that ran and failed is still in a block, and still costs its fee. */
  kind: 'confirmed' | 'reverted';
  blockNumber: bigint;
  /** Fee actually paid, in wei. */
  feePaid: bigint;
  tookSeconds: number;
}

export const confirmationPollMs = 3000;
/** Past this the screen keeps saying "On its way"; Activity carries on watching. */
export const confirmationTimeoutMs = 90_000;

interface ReceiptReader {
  receipt(hash: Hex): Promise<ReceiptInfo | null>;
}

/**
 * Watches for the receipt of a transaction we just sent. A failed read, a missing receipt or
 * running out of time leave it null, so the screen never claims an outcome it did not see.
 */
export function useConfirmation(
  readers: readonly ReceiptReader[] | null,
  hash: Hex | null,
  sentAtMs: number,
  nowMs: () => number,
): Confirmation | null {
  const [found, setFound] = useState<Confirmation | null>(null);
  // A fresh clock function each render must not restart the polling.
  const clock = useRef(nowMs);
  clock.current = nowMs;

  useEffect(() => {
    if (readers === null || hash === null || readers.length === 0) return undefined;
    const watched = readers;
    const target = hash;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();

    async function tick() {
      const answers = await Promise.allSettled(
        watched.map((reader) => Promise.resolve().then(() => reader.receipt(target))),
      );
      if (!live) return;
      const receipt = answers.flatMap((answer) =>
        answer.status === 'fulfilled' && answer.value !== null ? [answer.value] : [],
      )[0];
      if (receipt !== undefined) {
        setFound({
          kind: receipt.status === 'success' ? 'confirmed' : 'reverted',
          blockNumber: receipt.blockNumber,
          feePaid: receipt.feePaid,
          tookSeconds: Math.max(1, Math.round((clock.current() - sentAtMs) / 1000)),
        });
        return;
      }
      if (Date.now() - startedAt >= confirmationTimeoutMs) return;
      timer = setTimeout(() => void tick(), confirmationPollMs);
    }

    void tick();
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [readers, hash, sentAtMs]);

  return found;
}
