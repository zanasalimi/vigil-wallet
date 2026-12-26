import type { Address } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { KnownAddress } from '../address/address';
import { sameAddress } from '../address/address';
import type { DiscoveredToken } from '../store/persona';
import { findListedToken } from '../tokens/lists';
import type { LogObservation } from './build';
import type { ChainReader } from '../rpc/reader';
import { scanTransfers, type ScanResult } from './scan';

const firstPassDays = 30;
const dayMs = 86_400_000;
const maxLookups = 60;

export interface LoadInput {
  access: ChainAccess;
  chain: SupportedChain;
  account: Address;
  known: readonly KnownAddress[];
  discovered: readonly DiscoveredToken[];
  /** Continue below this block instead of starting at the head ("Load older"). */
  resumeBelow?: bigint;
}

export type LoadResult =
  | {
      ok: true;
      observations: LogObservation[];
      discovered: DiscoveredToken[];
      lowestBlock: bigint;
      complete: boolean;
    }
  | { ok: false };

/**
 * One 30 day slice of token transfers for an account on one network: the logs, their dates,
 * who sent the suspicious ones, and metadata of tokens not seen before.
 */
export async function loadActivity(input: LoadInput): Promise<LoadResult> {
  const span = BigInt(firstPassDays * input.chain.blocksPerDay);
  // Some public nodes refuse address-less log reads, so a second endpoint is tried before giving up.
  let reader: ChainReader | undefined;
  let scan: ScanResult = { ok: false };
  for (const candidate of input.access.display(input.chain, 2)) {
    let headBlock: bigint;
    try {
      headBlock =
        input.resumeBelow === undefined ? (await candidate.head()).number : input.resumeBelow - 1n;
    } catch {
      continue;
    }
    const stopAtBlock = headBlock > span ? headBlock - span + 1n : 0n;
    scan = await scanTransfers({
      reader: candidate,
      account: input.account,
      headBlock,
      stopAtBlock,
    });
    if (scan.ok) {
      reader = candidate;
      break;
    }
    if (scan.unsupported !== true) break;
  }
  if (reader === undefined || !scan.ok) return { ok: false };

  const times = new Map<bigint, number>();
  for (const block of new Set(scan.logs.map((entry) => entry.blockNumber))) {
    if (times.size >= maxLookups) break;
    try {
      times.set(block, Number(await reader.blockTime(block)) * 1000);
    } catch {
      // A block that cannot be dated falls back to the scan time below.
    }
  }
  const fallbackMs = Math.min(...times.values(), Number.MAX_SAFE_INTEGER);

  const observations: LogObservation[] = [];
  for (const entry of scan.logs) {
    let txSender: Address | null;
    if (sameAddress(entry.from, input.account) && entry.value === 0n) {
      try {
        txSender = (await reader.transaction(entry.transactionHash))?.from ?? null;
      } catch {
        txSender = null;
      }
    } else if (!sameAddress(entry.from, input.account)) {
      txSender = entry.from;
    } else {
      txSender = input.account;
    }
    observations.push({
      log: entry,
      atMs:
        times.get(entry.blockNumber) ??
        (fallbackMs === Number.MAX_SAFE_INTEGER ? 0 : fallbackMs - dayMs),
      txSender,
    });
  }

  const discovered: DiscoveredToken[] = [];
  const seen = new Set(
    input.discovered.map((token) => `${String(token.chainId)}:${token.address.toLowerCase()}`),
  );
  for (const entry of scan.logs) {
    if (entry.token === null) continue;
    const key = `${String(input.chain.id)}:${entry.token.toLowerCase()}`;
    if (seen.has(key) || findListedToken(input.chain.id, entry.token) !== undefined) continue;
    seen.add(key);
    try {
      const meta = await reader.tokenMetadata(entry.token);
      if (meta !== null)
        discovered.push({ chainId: input.chain.id, address: entry.token, ...meta });
    } catch {
      // Unreadable metadata means the token stays unknown and hidden.
    }
  }

  return {
    ok: true,
    observations,
    discovered,
    lowestBlock: scan.lowestBlock,
    complete: scan.complete,
  };
}
