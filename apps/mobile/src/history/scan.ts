import type { Address } from 'viem';

import { isCapabilityError } from '../rpc/capability';
import type { ChainReader, TransferLog } from '../rpc/reader';

export const defaultChunkBlocks = 2000n;
/** Public nodes answer a deep scan slowly, so one pass stops here and "Load older" resumes it. */
export const defaultMaxChunks = 40;
const smallestChunk = 50n;

export interface ScanInput {
  reader: ChainReader;
  account: Address;
  /** Newest block to scan, inclusive. */
  headBlock: bigint;
  /** Oldest block to scan, inclusive. */
  stopAtBlock: bigint;
  chunkSize?: bigint;
  maxChunks?: number;
}

export type ScanResult =
  | { ok: true; logs: TransferLog[]; lowestBlock: bigint; complete: boolean }
  /** `unsupported` means this endpoint cannot serve the query at all, so another may. */
  | { ok: false; unsupported?: true };

function rangeTooLarge(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return /range|too (large|many)|exceed|limit|10000|more than/.test(message);
}

/**
 * Walks backwards from the head reading ERC-20 transfer logs. A node that rejects a range as
 * too large gets half of it; the scan is resumable from `lowestBlock`.
 */
export async function scanTransfers(input: ScanInput): Promise<ScanResult> {
  const logs: TransferLog[] = [];
  let size = input.chunkSize ?? defaultChunkBlocks;
  const budget = input.maxChunks ?? defaultMaxChunks;
  let high = input.headBlock;
  let chunks = 0;

  while (high >= input.stopAtBlock && chunks < budget) {
    const low = high - size + 1n > input.stopAtBlock ? high - size + 1n : input.stopAtBlock;
    try {
      logs.push(...(await input.reader.transferLogs(input.account, low, high)));
    } catch (error) {
      if (rangeTooLarge(error) && size > smallestChunk) {
        size /= 2n;
        continue;
      }
      if (isCapabilityError(error)) return { ok: false, unsupported: true };
      return { ok: false };
    }
    chunks += 1;
    high = low - 1n;
  }
  return {
    ok: true,
    logs,
    lowestBlock: high + 1n,
    complete: high < input.stopAtBlock,
  };
}
