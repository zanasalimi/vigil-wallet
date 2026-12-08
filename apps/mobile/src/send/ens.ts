import { normalize } from 'viem/ens';
import type { Address } from 'viem';

import { sameAddress } from '../address/address';
import type { NetworkMode, SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';

export type NameResult =
  | { kind: 'resolved'; name: string; address: Address; chainRecordMissing: boolean }
  /** The name fails ENSIP-15 normalisation or mixes scripts. */
  | { kind: 'unusual' }
  | { kind: 'no-address'; name: string }
  /** Sources disagreed, one failed, or none was reachable: the app will not guess. */
  | { kind: 'unconfirmed' };

// ENSIP-11: a chain's address record lives under coin type 0x80000000 OR the chain id.
const evmCoinTypeBase = 0x80000000n;
const layerOne = new Set([1, 11155111]);

async function ask(
  readers: readonly [ChainReader, ChainReader],
  name: string,
  coinType: bigint | null,
): Promise<'failed' | 'disagree' | Address | null> {
  const [first, second] = await Promise.allSettled(
    readers.map((reader) => reader.ensAddress(name, coinType)),
  );
  if (first?.status !== 'fulfilled' || second?.status !== 'fulfilled') return 'failed';
  if (first.value === null && second.value === null) return null;
  if (first.value === null || second.value === null) return 'disagree';
  return sameAddress(first.value, second.value) ? first.value : 'disagree';
}

/**
 * Resolves a name through the registry of the current mode, using two sources that must
 * agree. A chain-specific record wins on a layer two; otherwise the main address is used and
 * the caller says so.
 */
export async function resolveName(
  access: ChainAccess,
  mode: NetworkMode,
  chain: SupportedChain,
  input: string,
): Promise<NameResult> {
  const typed = input.trim();
  let name: string;
  try {
    name = normalize(typed);
  } catch {
    return { kind: 'unusual' };
  }
  // Normalisation silently drops invisible characters. A name that only resolves after
  // such a rewrite is not what the user saw, so it is refused instead of corrected.
  if (name === '' || name !== typed.normalize('NFC').toLowerCase()) return { kind: 'unusual' };
  const pair = access.ensPair(mode);
  if (pair === null) return { kind: 'unconfirmed' };

  if (!layerOne.has(chain.id)) {
    const specific = await ask(pair, name, evmCoinTypeBase | BigInt(chain.id));
    if (specific === 'failed' || specific === 'disagree') return { kind: 'unconfirmed' };
    if (specific !== null) {
      return { kind: 'resolved', name, address: specific, chainRecordMissing: false };
    }
  }
  const main = await ask(pair, name, null);
  if (main === 'failed' || main === 'disagree') return { kind: 'unconfirmed' };
  if (main === null) return { kind: 'no-address', name };
  return { kind: 'resolved', name, address: main, chainRecordMissing: !layerOne.has(chain.id) };
}
