import { fakeReader } from '../../test/fakes/reader';
import type { TransferLog } from '../rpc/reader';
import { scanTransfers } from './scan';

const account = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

const log = (block: bigint, index = 0): TransferLog => ({
  token,
  from: account,
  to: token,
  value: 1n,
  blockNumber: block,
  transactionHash: `0x${block.toString(16).padStart(64, '0')}`,
  logIndex: index,
});

describe('scanTransfers', () => {
  it('scans backwards from the head in chunks of 2,000 blocks', async () => {
    const ranges: [bigint, bigint][] = [];
    const reader = fakeReader('a', {
      transferLogs: (_account, from, to) => {
        ranges.push([from, to]);
        return Promise.resolve([]);
      },
    });
    const result = await scanTransfers({
      reader,
      account,
      headBlock: 10_000n,
      stopAtBlock: 6_001n,
      chunkSize: 2000n,
    });
    expect(ranges).toEqual([
      [8001n, 10_000n],
      [6001n, 8000n],
    ]);
    expect(result).toMatchObject({ ok: true, lowestBlock: 6001n, complete: true });
  });

  it('collects logs from every chunk', async () => {
    const reader = fakeReader('a', {
      transferLogs: (_account, from) =>
        Promise.resolve(from === 4001n ? [log(5500n)] : from === 2001n ? [log(3000n)] : []),
    });
    const result = await scanTransfers({
      reader,
      account,
      headBlock: 6_000n,
      stopAtBlock: 1n,
      chunkSize: 2000n,
    });
    expect(result.ok && result.logs.map((entry) => entry.blockNumber)).toEqual([5500n, 3000n]);
  });

  it('halves the range when a node says it is too large', async () => {
    const sizes: bigint[] = [];
    const reader = fakeReader('a', {
      transferLogs: (_account, from, to) => {
        const size = to - from + 1n;
        sizes.push(size);
        return size > 500n
          ? Promise.reject(
              new Error('query returned more than 10000 results; block range is too large'),
            )
          : Promise.resolve([]);
      },
    });
    const result = await scanTransfers({
      reader,
      account,
      headBlock: 2_000n,
      stopAtBlock: 1n,
      chunkSize: 2000n,
    });
    expect(sizes.slice(0, 3)).toEqual([2000n, 1000n, 500n]);
    expect(result).toMatchObject({ ok: true, complete: true });
  });

  it('stops after the chunk budget and reports where it got to', async () => {
    const reader = fakeReader('a', { transferLogs: () => Promise.resolve([]) });
    const result = await scanTransfers({
      reader,
      account,
      headBlock: 100_000n,
      stopAtBlock: 1n,
      chunkSize: 2000n,
      maxChunks: 3,
    });
    expect(result).toMatchObject({ ok: true, lowestBlock: 94_001n, complete: false });
  });

  it('never goes below block zero', async () => {
    const reader = fakeReader('a', { transferLogs: () => Promise.resolve([]) });
    const result = await scanTransfers({
      reader,
      account,
      headBlock: 1_000n,
      stopAtBlock: 0n,
      chunkSize: 2000n,
    });
    expect(result).toMatchObject({ ok: true, lowestBlock: 0n, complete: true });
  });

  it('fails when the node keeps failing', async () => {
    const reader = fakeReader('a');
    expect(
      await scanTransfers({ reader, account, headBlock: 5000n, stopAtBlock: 1n, chunkSize: 2000n }),
    ).toEqual({ ok: false });
  });

  it('reports an endpoint that cannot serve address-less log reads as unsupported', async () => {
    const reader = fakeReader('a', {
      transferLogs: () => Promise.reject(new Error('Please specify an address in your request')),
    });
    const result = await scanTransfers({ reader, account, headBlock: 100n, stopAtBlock: 1n });
    expect(result).toEqual({ ok: false, unsupported: true });
  });
});
