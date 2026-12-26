import {
  createPublicClient,
  custom,
  encodeAbiParameters,
  pad,
  toEventSelector,
  toHex,
  type Hex,
} from 'viem';
import { sepolia } from 'viem/chains';

import { viemReader } from './viemReader';

const account = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

function readerFor(handler: (method: string, params: unknown) => unknown) {
  const calls: string[] = [];
  const client = createPublicClient({
    chain: sepolia,
    transport: custom({
      request: ({ method, params }: { method: string; params?: unknown }) => {
        calls.push(method);
        return Promise.resolve(handler(method, params));
      },
    }),
  });
  return { reader: viemReader(client, 'https://rpc.example'), calls };
}

describe('viemReader', () => {
  it('reads the chain id', async () => {
    const { reader } = readerFor(() => toHex(11155111));
    expect(await reader.chainId()).toBe(11155111);
  });

  it('reads the head with its base fee', async () => {
    const { reader } = readerFor(() => ({
      number: toHex(100),
      timestamp: toHex(1700000000),
      baseFeePerGas: toHex(7),
      hash: `0x${'1'.repeat(64)}`,
      transactions: [],
    }));
    expect(await reader.head()).toEqual({
      number: 100n,
      timestamp: 1700000000n,
      baseFeePerGas: 7n,
    });
  });

  it('reads the balance at a given block', async () => {
    const { reader, calls } = readerFor((method, params) => {
      expect(method).toBe('eth_getBalance');
      expect(params).toEqual([account, toHex(120)]);
      return toHex(5);
    });
    expect(await reader.balance(account, 120n)).toBe(5n);
    expect(calls).toHaveLength(1);
  });

  it('asks for the pending transaction count', async () => {
    const { reader } = readerFor((_method, params) => {
      expect(params).toEqual([account, 'pending']);
      return toHex(41);
    });
    expect(await reader.transactionCount(account, 'pending')).toBe(41);
  });

  it('reads the code at a given block', async () => {
    const { reader } = readerFor((method, params) => {
      expect(method).toBe('eth_getCode');
      expect(params).toEqual([account, toHex(42)]);
      return '0x6001';
    });
    expect(await reader.codeAt(account, 42n)).toBe('0x6001');
  });

  it('treats empty code as 0x', async () => {
    const { reader } = readerFor(() => '0x');
    expect(await reader.code(account)).toBe('0x');
  });

  it('refuses token metadata that returns more than 256 bytes', async () => {
    const { reader } = readerFor(() => `0x${'00'.repeat(300)}`);
    expect(await reader.tokenMetadata(account)).toBeNull();
  });

  it('reads token metadata', async () => {
    const encodeString = (text: string) => {
      const bytes = Buffer.from(text);
      const padded = Buffer.concat([bytes, Buffer.alloc(32 - bytes.length)]);
      return `0x${'20'.padStart(64, '0')}${bytes.length.toString(16).padStart(64, '0')}${padded.toString('hex')}`;
    };
    const { reader } = readerFor((_method, params) => {
      const data = (params as [{ data: string }])[0].data;
      if (data.startsWith('0x95d89b41')) return encodeString('USDC');
      if (data.startsWith('0x06fdde03')) return encodeString('USD Coin');
      return `0x${'6'.padStart(64, '0')}`;
    });
    expect(await reader.tokenMetadata(account)).toEqual({
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
    });
  });

  it('falls back to the symbol when a token has no readable name', async () => {
    const encodeString = (text: string) => {
      const bytes = Buffer.from(text);
      const padded = Buffer.concat([bytes, Buffer.alloc(32 - bytes.length)]);
      return `0x${'20'.padStart(64, '0')}${bytes.length.toString(16).padStart(64, '0')}${padded.toString('hex')}`;
    };
    const { reader } = readerFor((_method, params) => {
      const data = (params as [{ data: string }])[0].data;
      if (data.startsWith('0x95d89b41')) return encodeString('MKR');
      if (data.startsWith('0x06fdde03')) return '0x';
      return `0x${'12'.padStart(64, '0')}`;
    });
    expect(await reader.tokenMetadata(account)).toEqual({
      symbol: 'MKR',
      name: 'MKR',
      decimals: 18,
    });
  });

  it('runs a read-only call and returns its data', async () => {
    const { reader, calls } = readerFor(() => '0x01');
    expect(await reader.call(account, '0x1234')).toBe('0x01');
    expect(calls).toEqual(['eth_call']);
  });

  it('treats a call with no data as an empty result', async () => {
    const { reader } = readerFor(() => '0x');
    expect(await reader.call(account, '0x1234')).toBe('0x');
  });

  it('reads a storage slot', async () => {
    const word = `0x${'0'.repeat(24)}${'ab'.repeat(20)}`;
    const { reader, calls } = readerFor(() => word);
    expect(await reader.storageAt(account, `0x${'0'.repeat(64)}`)).toBe(word);
    expect(calls).toEqual(['eth_getStorageAt']);
  });

  it('reads the tips paid over recent blocks at a percentile', async () => {
    const { reader } = readerFor((method, params) => {
      expect(method).toBe('eth_feeHistory');
      expect(params).toEqual([toHex(3), 'latest', [90]]);
      return {
        oldestBlock: toHex(10),
        baseFeePerGas: [toHex(5), toHex(6), toHex(7), toHex(8)],
        gasUsedRatio: [0.5, 0.5, 0.5],
        reward: [[toHex(1)], [toHex(4)], [toHex(2)]],
      };
    });
    expect(await reader.feeHistory(3, 90)).toEqual({ nextBaseFee: 8n, tips: [1n, 4n, 2n] });
  });

  it('reads the items queued on a Delay module from its logs', async () => {
    const delay = '0x1111111111111111111111111111111111111111';
    const to = '0x2222222222222222222222222222222222222222';
    const hash = `0x${'ab'.repeat(32)}`;
    const data = encodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }, { type: 'bytes' }, { type: 'uint8' }],
      [to, 5n, '0xa9059cbb', 0],
    );
    const { reader } = readerFor((method, params) => {
      expect(method).toBe('eth_getLogs');
      expect(params).toMatchObject([
        { address: delay.toLowerCase(), fromBlock: toHex(10), toBlock: toHex(20) },
      ]);
      return [
        {
          address: delay,
          topics: [
            '0x4c8a9c748e976c17c2eb2c2bc50da76eac9cd90ff529f0fe900e0c10a179f031',
            toHex(3n, { size: 32 }),
            hash,
          ],
          data,
          blockNumber: toHex(12),
          transactionHash: `0x${'cd'.repeat(32)}`,
          logIndex: toHex(0),
          blockHash: `0x${'ef'.repeat(32)}`,
          transactionIndex: toHex(0),
          removed: false,
        },
      ];
    });
    expect(await reader.queueLogs(delay, 10n, 20n)).toEqual([
      {
        nonce: 3n,
        txHash: hash,
        to,
        value: 5n,
        data: '0xa9059cbb',
        operation: 0,
        blockNumber: 12n,
      },
    ]);
  });

  it('reports the log a node emits for a plain ETH transfer as the native coin', async () => {
    const hash = `0x${'7'.repeat(64)}`;
    const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
    const emitted = (address: string, logIndex: number) => ({
      address,
      topics: [
        toEventSelector('Transfer(address,address,uint256)'),
        pad(account),
        pad('0x0000000000000000000000000000000000000B0b'),
      ],
      data: pad(toHex(1_001_000_000_000_000n)),
      blockNumber: toHex(100),
      transactionHash: hash,
      transactionIndex: toHex(0),
      blockHash: `0x${'1'.repeat(64)}`,
      logIndex: toHex(logIndex),
      removed: false,
    });
    const { reader } = readerFor(() => [
      emitted('0xfffffffffffffffffffffffffffffffffffffffe', 0),
      emitted(usdc.toLowerCase(), 1),
    ]);
    const logs = await reader.transferLogs(account, 1n, 100n);
    expect(logs.map((log) => [log.token, log.value])).toEqual([
      [null, 1_001_000_000_000_000n],
      [usdc, 1_001_000_000_000_000n],
    ]);
  });

  it('reads what a Safe ran for one module from its logs', async () => {
    const safe = '0x1111111111111111111111111111111111111111';
    const module = '0x2222222222222222222222222222222222222222';
    const { reader } = readerFor((method, params) => {
      expect(method).toBe('eth_getLogs');
      expect(params).toMatchObject([
        {
          address: safe,
          topics: [toEventSelector('ExecutionFromModuleSuccess(address)'), pad(module)],
        },
      ]);
      return [
        {
          address: safe,
          topics: [toEventSelector('ExecutionFromModuleSuccess(address)'), pad(module)],
          data: '0x',
          blockNumber: toHex(12),
          transactionHash: `0x${'cd'.repeat(32)}`,
          logIndex: toHex(4),
          blockHash: `0x${'ef'.repeat(32)}`,
          transactionIndex: toHex(0),
          removed: false,
        },
      ];
    });
    expect(await reader.moduleExecutions(safe, module, 10n, 20n)).toEqual([
      { transactionHash: `0x${'cd'.repeat(32)}`, blockNumber: 12n, logIndex: 4 },
    ]);
  });

  it('reads where a transaction went and what it carried, and says null when it is unknown', async () => {
    const to = '0x2222222222222222222222222222222222222222';
    const hash: Hex = `0x${'cd'.repeat(32)}`;
    const found = readerFor(() => ({
      hash,
      blockHash: `0x${'ef'.repeat(32)}`,
      blockNumber: toHex(12),
      from: account,
      to,
      input: '0xa9059cbb',
      nonce: toHex(1),
      gas: toHex(21000),
      gasPrice: toHex(1),
      value: toHex(0),
      transactionIndex: toHex(0),
      type: '0x0',
      v: toHex(27),
      r: `0x${'1'.repeat(64)}`,
      s: `0x${'2'.repeat(64)}`,
    }));
    expect(await found.reader.transactionCall(hash)).toEqual({ to, input: '0xa9059cbb' });
    const missing = readerFor(() => null);
    expect(await missing.reader.transactionCall(hash)).toBeNull();
  });
});
