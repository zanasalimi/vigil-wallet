import { parseTransaction, type Address, type Hex } from 'viem';

import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readBalance, readFees } from '../rpc/crossCheck';
import type { SentRecord } from '../store/persona';
import { bufferL1Fee, maxTotalFee, replacementOptions, type FeePair } from './fees';
import type { PreparedSend } from './prepare';
import { buildUnsignedTransaction, transferCall } from './transaction';

export type ReplaceKind = 'speed-up' | 'cancel';

/**
 * `slow`, `fast` and `fastest` are the three fee levels, shown to the user as Slow, Normal and
 * Fast. `balance` is what the account holds now, or null when it could not be read.
 */
export type ReplacementPlan =
  | {
      ok: true;
      slow: PreparedSend;
      fast: PreparedSend;
      fastest: PreparedSend;
      blocked: boolean;
      balance: bigint | null;
    }
  | { ok: false };

const cancelGas = 21_000n;

/**
 * The two ways to replace a stuck transaction in its own slot: the same payload at higher
 * fees, or a zero-value send to oneself. Both reuse the nonce of the original.
 */
export async function planReplacement(
  access: ChainAccess,
  original: SentRecord,
  kind: ReplaceKind,
): Promise<ReplacementPlan> {
  const chain = chainById(original.chainId);
  const pair = access.signingPair(chain);
  if (pair === null) return { ok: false };
  const quote = await readFees(pair);
  if (quote.kind === 'unavailable' || quote.kind === 'single') return { ok: false };

  const options = replacementOptions(
    { maxFeePerGas: original.maxFeePerGas, maxPriorityFeePerGas: original.maxPriorityFeePerGas },
    quote.value,
  );
  const call =
    kind === 'cancel'
      ? { to: original.from, value: 0n, data: '0x' as const }
      : original.kind === 'revoke'
        ? signedCall(original.rawTransaction)
        : transferCall({ recipient: original.to, amount: original.amount, token: original.token });
  if (call === null) return { ok: false };
  const gasLimit = kind === 'cancel' ? cancelGas : original.gasLimit;

  const build = async (fees: FeePair): Promise<PreparedSend | null> => {
    const unsigned = buildUnsignedTransaction({
      chainId: chain.id,
      nonce: original.nonce,
      call,
      gas: gasLimit,
      fees,
    });
    let l1Fee: bigint | null = null;
    if (chain.feeModel === 'op-stack') {
      try {
        l1Fee = await pair[0].l1Fee(unsigned);
      } catch {
        return null;
      }
    }
    const l1FeeBuffer = l1Fee === null ? 0n : bufferL1Fee(l1Fee);
    const cautions =
      quote.kind === 'disagree'
        ? (['replaces_pending', 'sources_disagree'] as const)
        : (['replaces_pending'] as const);
    return {
      nonce: original.nonce,
      gasLimit,
      ...fees,
      l1FeeBuffer,
      maxTotalFee: maxTotalFee({ gasLimit, maxFeePerGas: fees.maxFeePerGas, l1FeeBuffer }),
      unsignedTransaction: unsigned,
      cautions,
      request: {
        chainId: chain.id,
        unsignedTransaction: unsigned,
        assets: [],
        head: null,
        l1FeeEstimate: l1Fee,
        cautions,
      },
    };
  };

  // Cancel always uses the Fast fees (spec); the second option repeats it.
  const [slow, fast, fastest, held] = await Promise.all([
    build(kind === 'cancel' ? options.fast : options.slow),
    build(options.fast),
    build(kind === 'cancel' ? options.fast : options.fastest),
    readBalance(pair, original.from),
  ]);
  if (slow === null || fast === null || fastest === null) return { ok: false };
  const balance = held.kind === 'unavailable' ? null : held.value;
  return { ok: true, slow, fast, fastest, blocked: options.blocked, balance };
}

/** A revoke is replaced by the exact call the core built, read back from what was signed. */
function signedCall(raw: Hex): { to: Address; value: bigint; data: Hex } | null {
  try {
    const parsed = parseTransaction(raw);
    if (parsed.to === undefined || parsed.to === null || parsed.data === undefined) return null;
    return { to: parsed.to, value: parsed.value ?? 0n, data: parsed.data };
  } catch {
    return null;
  }
}
