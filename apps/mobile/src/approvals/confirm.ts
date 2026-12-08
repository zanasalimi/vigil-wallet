import {
  decodeAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  isAddressEqual,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';

import type { ChainReader } from '../rpc/reader';
import type { ApprovalRecord } from './types';

/** Multicall3 is deployed at this address on every chain Vigil supports. */
export const multicall3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';
/** The canonical Permit2 deployment, the same address on every supported chain. */
export const permit2: Address = '0x000000000022D473030F116dDEE9F6B43aC78BA3';

const batchSize = 100;

export type Confirmation =
  /** The chain still holds the grant. `amount` is the chain's figure, null where none applies. */
  | { kind: 'active'; amount: bigint | null }
  | { kind: 'gone' }
  /**
   * The token answers yes to ERC-165 for ERC-721. On a collection `approve(spender, 0)` approves
   * the spender for token 0 instead of clearing an allowance, so no allowance revoke is built.
   */
  | { kind: 'nft-collection' }
  /** The read failed. The row stays, because hiding a grant is worse than not knowing its size. */
  | { kind: 'unconfirmed' };

const abi = parseAbi([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function isApprovedForAll(address owner, address operator) view returns (bool)',
  'function getApproved(uint256 tokenId) view returns (address)',
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
]);
const erc721InterfaceId: Hex = '0x80ac58cd';
const permit2Abi = parseAbi([
  'function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
]);

function callFor(owner: Address, record: ApprovalRecord): { target: Address; data: Hex } {
  switch (record.standard) {
    case 'erc20':
      return {
        target: record.token,
        data: encodeFunctionData({ abi, functionName: 'allowance', args: [owner, record.spender] }),
      };
    case 'erc721':
      return {
        target: record.token,
        data: encodeFunctionData({
          abi,
          functionName: 'getApproved',
          args: [record.tokenId ?? 0n],
        }),
      };
    case 'erc721_all':
    case 'erc1155_all':
      return {
        target: record.token,
        data: encodeFunctionData({
          abi,
          functionName: 'isApprovedForAll',
          args: [owner, record.spender],
        }),
      };
    case 'permit2':
      return {
        target: permit2,
        data: encodeFunctionData({
          abi: permit2Abi,
          functionName: 'allowance',
          args: [owner, record.token, record.spender],
        }),
      };
  }
}

function interpret(record: ApprovalRecord, data: Hex, nowSeconds: number): Confirmation {
  try {
    switch (record.standard) {
      case 'erc20': {
        const amount = decodeFunctionResult({ abi, functionName: 'allowance', data });
        return amount === 0n ? { kind: 'gone' } : { kind: 'active', amount };
      }
      case 'erc721': {
        const approved = decodeFunctionResult({ abi, functionName: 'getApproved', data });
        return isAddressEqual(approved, record.spender)
          ? { kind: 'active', amount: null }
          : { kind: 'gone' };
      }
      case 'erc721_all':
      case 'erc1155_all':
        return decodeFunctionResult({ abi, functionName: 'isApprovedForAll', data })
          ? { kind: 'active', amount: null }
          : { kind: 'gone' };
      case 'permit2': {
        const [amount, expiration] = decodeAbiParameters(
          [{ type: 'uint160' }, { type: 'uint48' }, { type: 'uint48' }],
          data,
        );
        // Permit2 treats an allowance as spent once its expiry has passed.
        return amount === 0n || expiration <= nowSeconds
          ? { kind: 'gone' }
          : { kind: 'active', amount };
      }
    }
  } catch {
    return { kind: 'unconfirmed' };
  }
}

async function readBatch(
  reader: ChainReader,
  owner: Address,
  batch: readonly ApprovalRecord[],
  nowSeconds: number,
): Promise<Confirmation[]> {
  const calls = batch.map((record) => {
    const call = callFor(owner, record);
    return { target: call.target, allowFailure: true, callData: call.data };
  });
  const data = encodeFunctionData({ abi, functionName: 'aggregate3', args: [calls] });
  const returned = await reader.call(multicall3, data);
  const results = decodeFunctionResult({ abi, functionName: 'aggregate3', data: returned });
  const confirmations = batch.map((record, at): Confirmation => {
    const result = results[at];
    return result?.success === true
      ? interpret(record, result.returnData, nowSeconds)
      : { kind: 'unconfirmed' };
  });
  return flagCollections(reader, batch, confirmations);
}

/**
 * A live ERC-20 allowance is only revocable if the token is not an ERC-721 collection. A token
 * without ERC-165 reverts, which is the normal ERC-20 answer; only an explicit yes marks it.
 * A reader that cannot answer at all throws, so the batch moves to the next endpoint.
 */
async function flagCollections(
  reader: ChainReader,
  batch: readonly ApprovalRecord[],
  confirmations: Confirmation[],
): Promise<Confirmation[]> {
  const live = batch.flatMap((record, index) =>
    record.standard === 'erc20' && confirmations[index]?.kind === 'active'
      ? [{ index, token: record.token }]
      : [],
  );
  if (live.length === 0) return confirmations;
  const calls = live.map(({ token }) => ({
    target: token,
    allowFailure: true,
    callData: encodeFunctionData({
      abi,
      functionName: 'supportsInterface',
      args: [erc721InterfaceId],
    }),
  }));
  const data = encodeFunctionData({ abi, functionName: 'aggregate3', args: [calls] });
  const returned = await reader.call(multicall3, data);
  const results = decodeFunctionResult({ abi, functionName: 'aggregate3', data: returned });
  const out = [...confirmations];
  live.forEach(({ index }, position) => {
    const result = results[position];
    if (result?.success === true && isYes(result.returnData)) {
      out[index] = { kind: 'nft-collection' };
    }
  });
  return out;
}

function isYes(data: Hex): boolean {
  try {
    return decodeFunctionResult({ abi, functionName: 'supportsInterface', data });
  } catch {
    return false;
  }
}

/**
 * Reads what each grant allows right now from the chain, one Multicall3 call per hundred rows.
 * The server's amounts are never shown. Each batch tries the readers in turn; if none answers
 * its rows come back unconfirmed rather than hidden.
 */
export async function confirmApprovals(
  readers: readonly ChainReader[],
  owner: string,
  records: readonly ApprovalRecord[],
  nowSeconds: number,
): Promise<Confirmation[]> {
  const out: Confirmation[] = [];
  for (let at = 0; at < records.length; at += batchSize) {
    const batch = records.slice(at, at + batchSize);
    let answered: Confirmation[] | null = null;
    for (const reader of readers) {
      try {
        answered = await readBatch(reader, owner as Address, batch, nowSeconds);
        break;
      } catch {
        // This endpoint did not answer; the next one may.
      }
    }
    out.push(...(answered ?? batch.map((): Confirmation => ({ kind: 'unconfirmed' }))));
  }
  return out;
}
