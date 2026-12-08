import { decodeFunctionResult, encodeFunctionData, erc20Abi, type Address } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { isReadableDecimals } from '../money/amount';

/**
 * The decimals of a token the app has no list entry for, read from the chain. The number sets
 * how a typed amount becomes base units, so two independent sources must give the same
 * answer; any doubt returns null and the card then refuses to offer an exact amount.
 */
export async function readTokenDecimals(
  access: ChainAccess,
  chain: SupportedChain,
  token: Address,
): Promise<number | null> {
  const pair = access.signingPair(chain);
  if (pair === null) return null;
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'decimals' });
  const answers = await Promise.allSettled(
    pair.map(async (reader) =>
      decodeFunctionResult({
        abi: erc20Abi,
        functionName: 'decimals',
        data: await reader.call(token, data),
      }),
    ),
  );
  const [first, second] = answers;
  if (first?.status !== 'fulfilled' || second?.status !== 'fulfilled') return null;
  if (first.value !== second.value || !isReadableDecimals(first.value)) return null;
  return first.value;
}
