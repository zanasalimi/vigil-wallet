import { fakeReader } from '../../test/fakes/reader';
import { accessWith } from '../../test/fakes/services';
import { chainById } from '../chains/chains';
import type { TransferLog } from '../rpc/reader';
import { loadActivity } from './load';

const me = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const junk = '0x3333333333333333333333333333333333333333';
const other = '0x2222222222222222222222222222222222222222';
const sepolia = chainById(11155111);

const log = (overrides: Partial<TransferLog>): TransferLog => ({
  token: usdc,
  from: other,
  to: me,
  value: 5n,
  blockNumber: 100_000n,
  transactionHash: `0x${'1'.repeat(64)}`,
  logIndex: 0,
  ...overrides,
});

function reader(logs: TransferLog[], extra = {}) {
  return fakeReader('a', {
    head: () => Promise.resolve({ number: 100_010n, timestamp: 1n, baseFeePerGas: 1n }),
    transferLogs: (_account, from, to) =>
      Promise.resolve(logs.filter((entry) => entry.blockNumber >= from && entry.blockNumber <= to)),
    blockTime: (block) => Promise.resolve(block * 10n),
    transaction: () => Promise.resolve(null),
    tokenMetadata: () => Promise.resolve(null),
    ...extra,
  });
}

describe('loadActivity', () => {
  it('scans back 30 days from the head and dates logs from their blocks', async () => {
    const result = await loadActivity({
      access: accessWith([reader([log({})])]),
      chain: sepolia,
      account: me,
      known: [],
      discovered: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.observations).toHaveLength(1);
    expect(result.observations[0]?.atMs).toBe(100_000 * 10 * 1000);
  });

  it('reads the sender of a zero-value outgoing log so forgeries can be told apart', async () => {
    const forged = log({ from: me, to: other, value: 0n });
    const result = await loadActivity({
      access: accessWith([
        reader([forged], {
          transaction: () =>
            Promise.resolve({
              hash: forged.transactionHash,
              from: other,
              nonce: 1,
              blockNumber: 1n,
            }),
        }),
      ]),
      chain: sepolia,
      account: me,
      known: [],
      discovered: [],
    });
    expect(result.ok && result.observations[0]?.txSender).toBe(other);
  });

  it('never asks the native coin for token metadata', async () => {
    let asked = 0;
    const result = await loadActivity({
      access: accessWith([
        reader([log({ token: null })], {
          tokenMetadata: () => {
            asked += 1;
            return Promise.resolve(null);
          },
        }),
      ]),
      chain: sepolia,
      account: me,
      known: [],
      discovered: [],
    });
    expect(result.ok && result.observations).toHaveLength(1);
    expect(asked).toBe(0);
  });

  it('learns unlisted tokens from their metadata', async () => {
    const result = await loadActivity({
      access: accessWith([
        reader([log({ token: junk })], {
          tokenMetadata: () => Promise.resolve({ symbol: 'JUNK', name: 'Junk', decimals: 18 }),
        }),
      ]),
      chain: sepolia,
      account: me,
      known: [],
      discovered: [],
    });
    expect(result.ok && result.discovered).toEqual([
      { chainId: 11155111, address: junk, symbol: 'JUNK', name: 'Junk', decimals: 18 },
    ]);
  });

  it('does not look up listed or already discovered tokens', async () => {
    const lookup = jest.fn(() => Promise.resolve(null));
    await loadActivity({
      access: accessWith([
        reader([log({}), log({ token: junk, logIndex: 1 })], { tokenMetadata: lookup }),
      ]),
      chain: sepolia,
      account: me,
      known: [],
      discovered: [{ chainId: 11155111, address: junk, symbol: 'J', name: 'J', decimals: 18 }],
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('resumes below a previous scan for "Load older"', async () => {
    const ranges: bigint[] = [];
    const spy = reader([], {
      transferLogs: (_account: string, _from: bigint, to: bigint) => {
        ranges.push(to);
        return Promise.resolve([]);
      },
    });
    await loadActivity({
      access: accessWith([spy]),
      chain: sepolia,
      account: me,
      known: [],
      discovered: [],
      resumeBelow: 50_000n,
    });
    expect(ranges[0]).toBe(49_999n);
  });

  it('fails when no endpoint can be read', async () => {
    expect(
      await loadActivity({
        access: accessWith([fakeReader('a')]),
        chain: sepolia,
        account: me,
        known: [],
        discovered: [],
      }),
    ).toEqual({ ok: false });
    expect(
      await loadActivity({
        access: accessWith([]),
        chain: sepolia,
        account: me,
        known: [],
        discovered: [],
      }),
    ).toEqual({ ok: false });
  });

  it('asks the next endpoint when the first cannot serve address-less log reads', async () => {
    const refusing = reader([], {
      transferLogs: () => Promise.reject(new Error('Please specify an address in your request')),
    });
    const result = await loadActivity({
      access: accessWith([refusing, reader([log({})])]),
      chain: sepolia,
      account: me,
      known: [],
      discovered: [],
    });
    expect(result.ok && result.observations).toHaveLength(1);
  });
});
