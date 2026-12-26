import {
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  parseAbi,
  parseAbiItem,
  createPublicClient,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainReader, QueueLog, TransferLog } from './reader';

/** A call that takes longer than this counts as a failure of the endpoint. */
export const requestTimeoutMs = 5000;

const batchSize = 200;
// A token's name or symbol is a short string; anything larger is refused before decoding.
const maxReturnBytes = 256;
const gasPriceOracle: Address = '0x420000000000000000000000000000000000000F';
const oracleAbi = parseAbi(['function getL1Fee(bytes data) view returns (uint256)']);
const transferEvent = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)',
);

const moduleSuccessEvent = parseAbiItem('event ExecutionFromModuleSuccess(address indexed module)');

const transactionAddedEvent = parseAbiItem(
  'event TransactionAdded(uint256 indexed queueNonce, bytes32 indexed txHash, address to, uint256 value, bytes data, uint8 operation)',
);

// Since EIP-7708 a plain ETH transfer emits an ERC-20 shaped log from this system address. It
// holds no code, so no token contract can emit from it.
const nativeEmitter: Address = '0xfffffffffffffffffffffffffffffffffffffffe';

async function limitedCall(
  client: PublicClient,
  token: Address,
  functionName: 'name' | 'symbol' | 'decimals',
): Promise<Hex | null> {
  const data = encodeFunctionData({ abi: erc20Abi, functionName });
  const result = await client.call({ to: token, data });
  const returned = result.data;
  if (returned === undefined || (returned.length - 2) / 2 > maxReturnBytes) return null;
  return returned;
}

/** The token's own name, or its symbol when the name is missing or unreadable. */
function nameFrom(data: Hex | null, symbol: string): string {
  if (data === null) return symbol;
  try {
    return decodeFunctionResult({ abi: erc20Abi, functionName: 'name', data }) || symbol;
  } catch {
    return symbol;
  }
}

/** Wraps a viem client in the narrow reader interface the wallet reads through. */
export function viemReader(client: PublicClient, url: string): ChainReader {
  return {
    url,
    chainId: () => client.getChainId(),
    async head() {
      const block = await client.getBlock({ blockTag: 'latest' });
      return {
        number: block.number,
        timestamp: block.timestamp,
        baseFeePerGas: block.baseFeePerGas ?? null,
      };
    },
    async blockTime(blockNumber) {
      return (await client.getBlock({ blockNumber })).timestamp;
    },
    balance: (address, blockNumber) => client.getBalance({ address, blockNumber }),
    transactionCount: (address, blockTag) => client.getTransactionCount({ address, blockTag }),
    async code(address) {
      return (await client.getCode({ address })) ?? '0x';
    },
    async codeAt(address, blockNumber) {
      return (await client.getCode({ address, blockNumber })) ?? '0x';
    },
    priorityFee: () => client.estimateMaxPriorityFeePerGas(),
    estimateGas: (call) =>
      client.estimateGas({
        account: call.from,
        to: call.to,
        value: call.value,
        ...(call.data === undefined ? {} : { data: call.data }),
      }),
    l1Fee: (unsignedTransaction) =>
      client.readContract({
        address: gasPriceOracle,
        abi: oracleAbi,
        functionName: 'getL1Fee',
        args: [unsignedTransaction],
      }),
    async tokenBalances(owner, tokens, blockNumber) {
      const out: (bigint | null)[] = [];
      for (let at = 0; at < tokens.length; at += batchSize) {
        const slice = tokens.slice(at, at + batchSize);
        const results = await client.multicall({
          allowFailure: true,
          blockNumber,
          contracts: slice.map((address) => ({
            address,
            abi: erc20Abi,
            functionName: 'balanceOf' as const,
            args: [owner] as const,
          })),
        });
        for (const result of results) out.push(result.status === 'success' ? result.result : null);
      }
      return out;
    },
    async tokenMetadata(token) {
      try {
        const [symbolData, nameData, decimalsData] = await Promise.all([
          limitedCall(client, token, 'symbol'),
          // Some tokens have no name() or answer it in another shape; they still have a symbol.
          limitedCall(client, token, 'name').catch(() => null),
          limitedCall(client, token, 'decimals'),
        ]);
        if (symbolData === null || decimalsData === null) return null;
        const symbol = decodeFunctionResult({
          abi: erc20Abi,
          functionName: 'symbol',
          data: symbolData,
        });
        return {
          symbol,
          name: nameFrom(nameData, symbol),
          decimals: decodeFunctionResult({
            abi: erc20Abi,
            functionName: 'decimals',
            data: decimalsData,
          }),
        };
      } catch {
        // A contract that does not implement the metadata calls is simply not a readable token.
        return null;
      }
    },
    async ensAddress(name, coinType) {
      const address = await client.getEnsAddress({
        name,
        ...(coinType === null ? {} : { coinType }),
      });
      return address === null ? null : getAddress(address);
    },
    async transferLogs(account, fromBlock, toBlock): Promise<TransferLog[]> {
      const range = { fromBlock, toBlock, event: transferEvent, strict: true } as const;
      const [sent, received] = await Promise.all([
        client.getLogs({ ...range, args: { from: account } }),
        client.getLogs({ ...range, args: { to: account } }),
      ]);
      const seen = new Set<string>();
      const out: TransferLog[] = [];
      for (const log of [...sent, ...received]) {
        const key = `${log.transactionHash}:${String(log.logIndex)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          token: log.address.toLowerCase() === nativeEmitter ? null : getAddress(log.address),
          from: getAddress(log.args.from),
          to: getAddress(log.args.to),
          value: log.args.value,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash,
          logIndex: log.logIndex,
        });
      }
      return out;
    },
    async queueLogs(delay, fromBlock, toBlock): Promise<QueueLog[]> {
      const logs = await client.getLogs({
        address: delay,
        event: transactionAddedEvent,
        fromBlock,
        toBlock,
        strict: true,
      });
      return logs.map((log) => ({
        nonce: log.args.queueNonce,
        txHash: log.args.txHash,
        to: getAddress(log.args.to),
        value: log.args.value,
        data: log.args.data,
        operation: log.args.operation,
        blockNumber: log.blockNumber,
      }));
    },
    async moduleExecutions(safe, module, fromBlock, toBlock) {
      const logs = await client.getLogs({
        address: safe,
        event: moduleSuccessEvent,
        args: { module },
        fromBlock,
        toBlock,
        strict: true,
      });
      return logs.map((log) => ({
        transactionHash: log.transactionHash,
        blockNumber: log.blockNumber,
        logIndex: log.logIndex,
      }));
    },
    async transactionCall(hash) {
      try {
        const tx = await client.getTransaction({ hash });
        return { to: tx.to === null ? null : getAddress(tx.to), input: tx.input };
      } catch {
        return null;
      }
    },
    async transaction(hash) {
      try {
        const tx = await client.getTransaction({ hash });
        return { hash: tx.hash, from: tx.from, nonce: tx.nonce, blockNumber: tx.blockNumber };
      } catch {
        // Not seen by this endpoint; the caller decides what a missing transaction means.
        return null;
      }
    },
    async receipt(hash) {
      try {
        const receipt = await client.getTransactionReceipt({ hash });
        const l1Fee = 'l1Fee' in receipt && typeof receipt.l1Fee === 'bigint' ? receipt.l1Fee : 0n;
        return {
          status: receipt.status,
          blockNumber: receipt.blockNumber,
          feePaid: receipt.gasUsed * receipt.effectiveGasPrice + l1Fee,
        };
      } catch {
        return null;
      }
    },
    broadcast: (rawTransaction) =>
      client.sendRawTransaction({ serializedTransaction: rawTransaction }),
    async call(to, data) {
      const result = await client.call({ to, data });
      return result.data ?? '0x';
    },
    async storageAt(address, slot) {
      return (await client.getStorageAt({ address, slot })) ?? `0x${'0'.repeat(64)}`;
    },
    async feeHistory(blocks, percentile) {
      const history = await client.getFeeHistory({
        blockCount: blocks,
        blockTag: 'latest',
        rewardPercentiles: [percentile],
      });
      const next = history.baseFeePerGas[history.baseFeePerGas.length - 1];
      return {
        nextBaseFee: next ?? 0n,
        tips: (history.reward ?? []).map((row) => row[0] ?? 0n),
      };
    },
  };
}

/** A reader for a public endpoint of a supported chain, with the contract's 5 s timeout. */
export function createReader(chain: SupportedChain, url: string): ChainReader {
  const client = createPublicClient({
    chain: chain.viem,
    transport: http(url, { timeout: requestTimeoutMs, retryCount: 0 }),
  });
  return viemReader(client, url);
}
