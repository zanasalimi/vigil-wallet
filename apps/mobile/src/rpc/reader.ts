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
  token: Address;
  from: Address;
  to: Address;
  value: bigint;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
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
  transaction(hash: Hex): Promise<TransactionInfo | null>;
  receipt(hash: Hex): Promise<ReceiptInfo | null>;
  broadcast(rawTransaction: Hex): Promise<Hex>;
}
