import { act, renderHook } from '@testing-library/react-native';

import type { ReceiptInfo } from '../rpc/reader';
import { confirmationTimeoutMs, useConfirmation } from './useConfirmation';

const hash = `0x${'ab'.repeat(32)}` as const;
const landed: ReceiptInfo = {
  status: 'success',
  blockNumber: 24_881_302n,
  feePaid: 3_100_000_000_000n,
};

function readerOf(receipt: () => Promise<ReceiptInfo | null>) {
  return [{ receipt }];
}

describe('useConfirmation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('stays null until a receipt shows, then reports the block, fee and seconds taken', async () => {
    const answers: (ReceiptInfo | null)[] = [null, landed];
    const receipt = jest.fn(() => Promise.resolve(answers.shift() ?? null));
    let now = 10_000;
    const readers = readerOf(receipt);
    const { result } = await renderHook(() => useConfirmation(readers, hash, 10_000, () => now));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toBeNull();
    now = 13_400;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3000);
    });
    expect(result.current).toEqual({
      kind: 'confirmed',
      blockNumber: 24_881_302n,
      feePaid: 3_100_000_000_000n,
      tookSeconds: 3,
    });
  });

  it('reports a reverted transaction as failed, never confirmed, and stops asking', async () => {
    const receipt = jest.fn(() => Promise.resolve({ ...landed, status: 'reverted' as const }));
    const readers = readerOf(receipt);
    const { result } = await renderHook(() => useConfirmation(readers, hash, 0, () => 4000));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual({
      kind: 'reverted',
      blockNumber: 24_881_302n,
      feePaid: 3_100_000_000_000n,
      tookSeconds: 4,
    });
    const calls = receipt.mock.calls.length;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(receipt.mock.calls.length).toBe(calls);
  });

  it('treats a failing read as not confirmed and keeps trying', async () => {
    const receipt = jest
      .fn<Promise<ReceiptInfo | null>, []>()
      .mockRejectedValueOnce(new Error('rpc down'))
      .mockResolvedValue(landed);
    const readers = readerOf(receipt);
    const { result } = await renderHook(() => useConfirmation(readers, hash, 0, () => 2000));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(6000);
    });
    expect(result.current?.blockNumber).toBe(24_881_302n);
  });

  it('gives up after the timeout and stays null', async () => {
    const receipt = jest.fn(() => Promise.resolve(null));
    const readers = readerOf(receipt);
    const { result } = await renderHook(() => useConfirmation(readers, hash, 0, () => 0));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(confirmationTimeoutMs + 10_000);
    });
    const calls = receipt.mock.calls.length;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(20_000);
    });
    expect(receipt.mock.calls.length).toBe(calls);
    expect(result.current).toBeNull();
  });

  it('does nothing without a hash', async () => {
    const receipt = jest.fn(() => Promise.resolve(landed));
    const readers = readerOf(receipt);
    const { result } = await renderHook(() => useConfirmation(readers, null, 0, () => 0));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(receipt).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });
});
