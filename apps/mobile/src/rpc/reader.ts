import type { Address, Hex } from 'viem';

export interface BlockHead {
  number: bigint;
  /** Seconds since the epoch, as the chain reports it. */
  timestamp: bigint;
  baseFeePerGas: bigint | null;
}

export interface TokenMetadata {
  symbol: string;
  name: string;
  decimals: number;
}

export interface TransferLog {
  /** Null for the chain's own coin. */
  token: Address | null;
  from: Address;
  to: Address;
  value: bigint;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
}

/** One item added to a Delay module's queue, as its `TransactionAdded` log recorded it. */
export interface QueueLog {
  nonce: bigint;
  txHash: Hex;
  to: Address;
  value: bigint;
  data: Hex;
  /** 0 is a call, 1 a delegate call. */
  operation: number;
  blockNumber: bigint;
}

/** A Safe's note that a module ran a call for it, which is how an executed Delay item shows on chain. */
export interface ModuleExecutionLog {
  transactionHash: Hex;
  blockNumber: bigint;
  logIndex: number;
}

/** Where a transaction went and what it carried. */
export interface TransactionCall {
  to: Address | null;
  input: Hex;
}

export interface TransactionInfo {
  hash: Hex;
  from: Address;
  nonce: number;
  blockNumber: bigint | null;
}

export interface ReceiptInfo {
  status: 'success' | 'reverted';
  blockNumber: bigint;
  /** Fee actually paid in wei, execution plus any layer-one data fee the chain reports. */
  feePaid: bigint;
}

export interface CallRequest {
  from: Address;
  to: Address;
  value: bigint;
  data?: Hex;
}

export interface FeeHistory {
  /** Base fee of the block after the newest one. */
  nextBaseFee: bigint;
  /** The tip at the asked percentile for each of the last blocks, oldest first. */
  tips: bigint[];
}

/** One JSON-RPC endpoint seen through only what the wallet needs. */
export interface ChainReader {
  readonly url: string;
  chainId(): Promise<number>;
  head(): Promise<BlockHead>;
  /** Timestamp of a block in seconds, for dating transfers found in logs. */
  blockTime(blockNumber: bigint): Promise<bigint>;
  balance(address: Address, blockNumber: bigint): Promise<bigint>;
  transactionCount(address: Address, tag: 'pending' | 'latest'): Promise<number>;
  code(address: Address): Promise<Hex>;
  /** The code at a past block. Fails on an endpoint that has pruned that state. */
  codeAt(address: Address, blockNumber: bigint): Promise<Hex>;
  priorityFee(): Promise<bigint>;
  estimateGas(call: CallRequest): Promise<bigint>;
  /** Layer-one data fee of an unsigned transaction on an OP-stack chain, in wei. */
  l1Fee(unsignedTransaction: Hex): Promise<bigint>;
  /** `null` for a token whose call failed or returned something that is not a number. */
  tokenBalances(
    owner: Address,
    tokens: readonly Address[],
    blockNumber: bigint,
  ): Promise<(bigint | null)[]>;
  tokenMetadata(token: Address): Promise<TokenMetadata | null>;
  /** The address a name points to, using the chain-specific record when `coinType` is set. */
  ensAddress(name: string, coinType: bigint | null): Promise<Address | null>;
  transferLogs(account: Address, fromBlock: bigint, toBlock: bigint): Promise<TransferLog[]>;
  /** Every item queued on a Delay module in the range, for reading the queue without the server. */
  queueLogs(delay: Address, fromBlock: bigint, toBlock: bigint): Promise<QueueLog[]>;
  /** Every call the Safe ran for one module in the range, oldest first. */
  moduleExecutions(
    safe: Address,
    module: Address,
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<ModuleExecutionLog[]>;
  transactionCall(hash: Hex): Promise<TransactionCall | null>;
  transaction(hash: Hex): Promise<TransactionInfo | null>;
  receipt(hash: Hex): Promise<ReceiptInfo | null>;
  broadcast(rawTransaction: Hex): Promise<Hex>;
  /** A read-only `eth_call` at the latest block. An empty result is `0x`. */
  call(to: Address, data: Hex): Promise<Hex>;
  /** One 32-byte storage word at the latest block. */
  storageAt(address: Address, slot: Hex): Promise<Hex>;
  feeHistory(blocks: number, percentile: number): Promise<FeeHistory>;
}
