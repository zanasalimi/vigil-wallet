import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionResult,
  isAddressEqual,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';

import { multicall3 } from '../approvals/confirm';
import type { ChainReader } from '../rpc/reader';
import { kitGrants, kitHead, kitHoldings, tokenFacts } from './kitScenario';

const readAbi = parseAbi([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function isApprovedForAll(address owner, address operator) view returns (bool)',
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
]);

const notServed = (): Promise<never> =>
  Promise.reject(new Error('The kit scenario does not serve this read'));

const word = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value]);

/** What the chain would answer to one of the calls the approvals screen batches. */
function answer(chainId: number, target: Address, data: Hex): Hex {
  try {
    const call = decodeFunctionData({ abi: readAbi, data });
    if (call.functionName === 'allowance') {
      const [, spender] = call.args;
      const grant = kitGrants.find(
        (entry) =>
          entry.chainId === chainId &&
          isAddressEqual(entry.token, target) &&
          isAddressEqual(entry.spender, spender),
      );
      return word(grant?.amount ?? 0n);
    }
  } catch {
    // Anything else, such as an interface probe, is answered "no" below.
  }
  return word(0n);
}

/** A reader that answers from the kit's fixtures and from nothing else. */
export function scenarioReader(chainId: number, nowMs: () => number): ChainReader {
  const held = kitHoldings(chainId);
  return {
    url: `kit-scenario://${String(chainId)}`,
    chainId: () => Promise.resolve(chainId),
    head: () => Promise.resolve(kitHead(nowMs())),
    blockTime: () => Promise.resolve(BigInt(Math.floor(nowMs() / 1000))),
    balance: () => Promise.resolve(held.native),
    transactionCount: (_, tag) => Promise.resolve(tag === 'pending' ? 43 : 42),
    code: () => Promise.resolve('0x'),
    codeAt: () => Promise.resolve('0x'),
    priorityFee: () => Promise.resolve(1_000_000_000n),
    estimateGas: notServed,
    l1Fee: () => Promise.resolve(0n),
    tokenBalances: (_, tokens) =>
      Promise.resolve(
        tokens.map(
          (token) => held.tokens.find((entry) => isAddressEqual(entry.token, token))?.balance ?? 0n,
        ),
      ),
    tokenMetadata: (token) => Promise.resolve(tokenFacts[token.toLowerCase()] ?? null),
    ensAddress: () => Promise.resolve(null),
    transferLogs: () => Promise.resolve([]),
    queueLogs: () => Promise.resolve([]),
    moduleExecutions: () => Promise.resolve([]),
    transactionCall: () => Promise.resolve(null),
    transaction: (hash) =>
      Promise.resolve({ hash, from: zeroAddress, nonce: 42, blockNumber: null }),
    receipt: () => Promise.resolve(null),
    broadcast: () => Promise.reject(new Error('The kit scenario never sends a transaction')),
    call: (to, data) => {
      if (!isAddressEqual(to, multicall3)) return Promise.resolve(answer(chainId, to, data));
      const batch = decodeFunctionData({ abi: readAbi, data });
      if (batch.functionName !== 'aggregate3') return Promise.resolve('0x');
      const [calls] = batch.args;
      return Promise.resolve(
        encodeFunctionResult({
          abi: readAbi,
          functionName: 'aggregate3',
          result: calls.map((entry) => ({
            success: true,
            returnData: answer(chainId, entry.target, entry.callData),
          })),
        }),
      );
    },
    storageAt: () => Promise.resolve(word(0n)),
    feeHistory: () => Promise.resolve({ nextBaseFee: 12_000_000_000n, tips: [1_000_000_000n] }),
  };
}
