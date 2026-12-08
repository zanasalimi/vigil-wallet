import type { SentRecord } from '../store/persona';
import { canReplace, reconcile, type Observation } from './status';

const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as const;
const me = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

function record(n: number, overrides: Partial<SentRecord> = {}): SentRecord {
  return {
    hash: hash(n),
    chainId: 11155111,
    from: me,
    to: '0x1111111111111111111111111111111111111111',
    recipientName: null,
    token: null,
    amount: 1n,
    symbol: 'ETH',
    decimals: 18,
    nonce: 5,
    rawTransaction: '0x02',
    sentAtMs: 0,
    kind: 'send',
    replaces: null,
    status: 'pending',
    feePaid: null,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
    gasLimit: 21_000n,
    l1FeeBuffer: 0n,
    ...overrides,
  };
}

const minute = 60_000;
const unseen: Observation = { latestNonce: 5, receipt: null, seen: false };

describe('reconcile', () => {
  it('confirms a record with a successful receipt and keeps the fee', () => {
    const result = reconcile(
      [record(1)],
      {
        [hash(1)]: {
          latestNonce: 6,
          receipt: { status: 'success', blockNumber: 9n, feePaid: 77n },
          seen: true,
        },
      },
      1000,
    );
    expect(result.records[0]).toMatchObject({ status: 'confirmed', feePaid: 77n });
  });

  it('marks a reverted transaction failed with the fee paid', () => {
    const result = reconcile(
      [record(1)],
      {
        [hash(1)]: {
          latestNonce: 6,
          receipt: { status: 'reverted', blockNumber: 9n, feePaid: 5n },
          seen: true,
        },
      },
      0,
    );
    expect(result.records[0]).toMatchObject({ status: 'failed', feePaid: 5n });
  });

  it('stays pending while the nonce is unused and a node still knows it', () => {
    const result = reconcile(
      [record(1)],
      { [hash(1)]: { latestNonce: 5, receipt: null, seen: true } },
      60 * minute,
    );
    expect(result.records[0]?.status).toBe('pending');
  });

  it('stays pending for the first ten minutes even if no node has seen it', () => {
    expect(reconcile([record(1)], { [hash(1)]: unseen }, 9 * minute).records[0]?.status).toBe(
      'pending',
    );
  });

  it('is not sent once both endpoints have missed it for ten minutes and the nonce is unused', () => {
    expect(reconcile([record(1)], { [hash(1)]: unseen }, 10 * minute).records[0]?.status).toBe(
      'not-sent',
    );
  });

  it('comes back from not sent when a node sees it again', () => {
    const dropped = record(1, { status: 'not-sent' });
    expect(
      reconcile(
        [dropped],
        { [hash(1)]: { latestNonce: 5, receipt: null, seen: true } },
        11 * minute,
      ).records[0]?.status,
    ).toBe('pending');
  });

  it('marks a record replaced when another transaction used its nonce', () => {
    const original = record(1);
    const winner = record(2, { kind: 'speed-up', replaces: hash(1) });
    const result = reconcile(
      [winner, original],
      {
        [hash(1)]: { latestNonce: 6, receipt: null, seen: false },
        [hash(2)]: {
          latestNonce: 6,
          receipt: { status: 'success', blockNumber: 3n, feePaid: 2n },
          seen: true,
        },
      },
      0,
    );
    expect(result.records.find((entry) => entry.hash === hash(1))?.status).toBe('replaced');
    expect(result.records.find((entry) => entry.hash === hash(2))?.status).toBe('confirmed');
  });

  it('marks the original cancelled when its cancel confirmed', () => {
    const original = record(1);
    const cancel = record(2, { kind: 'cancel', replaces: hash(1) });
    const result = reconcile(
      [cancel, original],
      {
        [hash(1)]: { latestNonce: 6, receipt: null, seen: false },
        [hash(2)]: {
          latestNonce: 6,
          receipt: { status: 'success', blockNumber: 3n, feePaid: 2n },
          seen: true,
        },
      },
      0,
    );
    expect(result.records.find((entry) => entry.hash === hash(1))?.status).toBe('cancelled');
  });

  it('drops the replacement and says so when the original confirmed first', () => {
    const original = record(1);
    const cancel = record(2, { kind: 'cancel', replaces: hash(1) });
    const result = reconcile(
      [cancel, original],
      {
        [hash(1)]: {
          latestNonce: 6,
          receipt: { status: 'success', blockNumber: 3n, feePaid: 2n },
          seen: true,
        },
        [hash(2)]: { latestNonce: 6, receipt: null, seen: false },
      },
      0,
    );
    expect(result.records.map((entry) => entry.hash)).toEqual([hash(1)]);
    expect(result.originalConfirmedFirst).toBe(true);
  });

  it('leaves finished records alone', () => {
    const done = record(1, { status: 'confirmed', feePaid: 3n });
    expect(reconcile([done], {}, 99 * minute).records[0]).toEqual(done);
  });
});

describe('canReplace', () => {
  it('offers speed up and cancel after 30 seconds while the nonce is still free', () => {
    const entry = record(1, { sentAtMs: 0 });
    expect(canReplace(entry, 5, 29_999)).toBe(false);
    expect(canReplace(entry, 5, 30_000)).toBe(true);
  });

  it('does not offer them once the chain has moved past the nonce or the record is final', () => {
    expect(canReplace(record(1), 6, 60_000)).toBe(false);
    expect(canReplace(record(1, { status: 'confirmed' }), 5, 60_000)).toBe(false);
    expect(canReplace(record(1), null, 60_000)).toBe(false);
  });
});
