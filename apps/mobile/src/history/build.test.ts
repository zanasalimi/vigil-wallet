import type { TransferLog } from '../rpc/reader';
import type { ApprovalEvent, SentRecord } from '../store/persona';
import {
  buildHistory,
  filterEntries,
  searchEntries,
  type HistoryInput,
  type LogObservation,
} from './build';

const me = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const sara = `0x1234${'a'.repeat(32)}5678` as const;
const fakeSara = `0x1234${'b'.repeat(32)}5678` as const;
const stranger = '0x2222222222222222222222222222222222222222';
const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const junk = '0x3333333333333333333333333333333333333333';
const txHash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as const;

function log(overrides: Partial<TransferLog> = {}): TransferLog {
  return {
    token: usdc,
    from: stranger,
    to: me,
    value: 5_000_000n,
    blockNumber: 100n,
    transactionHash: txHash(1),
    logIndex: 0,
    ...overrides,
  };
}

function seen(entry: TransferLog, overrides: Partial<LogObservation> = {}): LogObservation {
  return { log: entry, atMs: 1_000, txSender: entry.from, ...overrides };
}

const tokens = (_chainId: number, address: string) =>
  address === junk
    ? { symbol: 'JUNK', decimals: 18, spam: true }
    : { symbol: 'USDC', decimals: 6, spam: false };

const base: Omit<HistoryInput, 'logs'> = {
  account: me,
  chainId: 11155111,
  sent: [],
  known: [{ address: sara, label: 'Sara', lastUsedAt: null }],
  tokenInfo: tokens,
  nowMs: 2_000,
};

function local(overrides: Partial<SentRecord> = {}): SentRecord {
  return {
    hash: txHash(9),
    chainId: 11155111,
    from: me,
    to: stranger,
    recipientName: null,
    token: null,
    amount: 10n ** 17n,
    symbol: 'ETH',
    decimals: 18,
    nonce: 3,
    rawTransaction: '0x02',
    sentAtMs: 5_000,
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

describe('buildHistory', () => {
  it('shows an ETH transfer read from the chain as ETH, sent or received', () => {
    const result = buildHistory({
      ...base,
      logs: [
        seen(log({ token: null, from: me, to: stranger, value: 1_001_000_000_000_000n }), {
          atMs: 2,
        }),
        seen(log({ token: null, value: 7n * 10n ** 15n, transactionHash: txHash(2) }), { atMs: 1 }),
      ],
      tokenInfo: () => ({ symbol: 'Unknown', decimals: 0, spam: true }),
    });
    expect(result.hidden).toEqual([]);
    expect(
      result.visible.map((entry) => [
        entry.direction,
        entry.token,
        entry.symbol,
        entry.decimals,
        entry.amount,
      ]),
    ).toEqual([
      ['sent', null, 'ETH', 18, 1_001_000_000_000_000n],
      ['received', null, 'ETH', 18, 7n * 10n ** 15n],
    ]);
  });

  it('lists received transfers and what Vigil sent, newest first', () => {
    const result = buildHistory({ ...base, sent: [local()], logs: [seen(log())] });
    expect(result.visible.map((entry) => [entry.direction, entry.symbol, entry.amount])).toEqual([
      ['sent', 'ETH', 10n ** 17n],
      ['received', 'USDC', 5_000_000n],
    ]);
    expect(result.hidden).toEqual([]);
  });

  it('shows a token send once, from the local record', () => {
    const outgoing = log({ from: me, to: stranger, transactionHash: txHash(9) });
    const result = buildHistory({
      ...base,
      sent: [local({ token: usdc, symbol: 'USDC', decimals: 6, amount: 5_000_000n })],
      logs: [seen(outgoing)],
    });
    expect(result.visible).toHaveLength(1);
    expect(result.visible[0]?.local).not.toBeNull();
  });

  it('shows a send made from this account elsewhere when the account itself signed it', () => {
    const external = log({ from: me, to: stranger, transactionHash: txHash(4) });
    const result = buildHistory({ ...base, logs: [seen(external, { txSender: me })] });
    expect(result.visible.map((entry) => entry.direction)).toEqual(['sent']);
  });

  it('hides a zero-value transfer that pretends to come from the account (a)', () => {
    const forged = log({ from: me, to: sara, value: 0n });
    const result = buildHistory({ ...base, logs: [seen(forged, { txSender: stranger })] });
    expect(result.visible).toEqual([]);
    expect(result.hidden[0]?.hidden).toBe('forged-zero');
  });

  it('hides incoming transfers of a token hidden as spam (b)', () => {
    const result = buildHistory({ ...base, logs: [seen(log({ token: junk }))] });
    expect(result.hidden[0]?.hidden).toBe('spam-token');
  });

  it('hides incoming transfers from a lookalike of a known address (c)', () => {
    const result = buildHistory({ ...base, logs: [seen(log({ from: fakeSara }))] });
    expect(result.hidden[0]?.hidden).toBe('lookalike-sender');
  });

  it('hides zero-value incoming transfers (d)', () => {
    const result = buildHistory({ ...base, logs: [seen(log({ value: 0n }))] });
    expect(result.hidden[0]?.hidden).toBe('zero-value');
  });

  it('hides a dust amount of the native coin from an address the account does not know', () => {
    const result = buildHistory({ ...base, logs: [seen(log({ token: null, value: 1n }))] });
    expect(result.hidden[0]?.hidden).toBe('dust');
  });

  it('shows native coin from a stranger above dust, and dust from a known address', () => {
    const result = buildHistory({
      ...base,
      logs: [
        seen(log({ token: null, value: 10n ** 12n, transactionHash: txHash(2) })),
        seen(log({ token: null, value: 1n, from: sara, transactionHash: txHash(3) })),
      ],
    });
    expect(result.visible).toHaveLength(2);
  });

  it('does not treat the known address itself as a lookalike', () => {
    const result = buildHistory({ ...base, logs: [seen(log({ from: sara }))] });
    expect(result.visible).toHaveLength(1);
  });

  it('only lists transfers that involve the account', () => {
    const result = buildHistory({ ...base, logs: [seen(log({ from: stranger, to: junk }))] });
    expect(result.visible).toEqual([]);
    expect(result.hidden).toEqual([]);
  });

  it('keeps local records of other networks and accounts out', () => {
    const result = buildHistory({
      ...base,
      sent: [local({ chainId: 1 }), local({ from: stranger })],
      logs: [],
    });
    expect(result.visible).toEqual([]);
  });
});

describe('filterEntries', () => {
  it('filters by direction', () => {
    const result = buildHistory({ ...base, sent: [local()], logs: [seen(log())] });
    expect(filterEntries(result.visible, 'sent')).toHaveLength(1);
    expect(filterEntries(result.visible, 'received')).toHaveLength(1);
    expect(filterEntries(result.visible, 'all')).toHaveLength(2);
  });

  it('keeps revokes under Approvals and out of Sent', () => {
    const revoke = local({ kind: 'revoke', hash: txHash(10), token: usdc, amount: 0n });
    const result = buildHistory({ ...base, sent: [local(), revoke], logs: [] });
    expect(filterEntries(result.visible, 'approvals').map((entry) => entry.local?.kind)).toEqual([
      'revoke',
    ]);
    expect(filterEntries(result.visible, 'sent').map((entry) => entry.local?.kind)).toEqual([
      'send',
    ]);
  });
});

describe('searchEntries', () => {
  const result = buildHistory({
    ...base,
    sent: [local({ to: sara, recipientName: 'Sara' })],
    logs: [seen(log())],
  });

  it('keeps everything for an empty query', () => {
    expect(searchEntries(result.visible, '  ')).toHaveLength(2);
  });

  it('finds a row by the name of the person, ignoring case', () => {
    expect(searchEntries(result.visible, 'sARa')).toHaveLength(1);
  });

  it('finds a row by token symbol', () => {
    expect(searchEntries(result.visible, 'usdc')).toHaveLength(1);
  });

  it('finds a row by the start of an address, with or without 0x', () => {
    expect(searchEntries(result.visible, '0x1234')).toHaveLength(1);
    expect(searchEntries(result.visible, '1234aa')).toHaveLength(1);
    expect(searchEntries(result.visible, '0x2222')).toHaveLength(1);
  });

  it('finds nothing for words that match no row', () => {
    expect(searchEntries(result.visible, 'nobody')).toEqual([]);
  });
});

describe('approvals an app asked for', () => {
  const event: ApprovalEvent = {
    id: txHash(20),
    outcome: 'granted',
    chainId: 11155111,
    from: me,
    token: usdc,
    symbol: 'USDC',
    decimals: 6,
    spender: stranger,
    amount: 250_000_000n,
    limited: true,
    atMs: 5_000,
    hash: txHash(20),
    status: 'confirmed',
    feePaid: null,
  };

  it('lists a grant and a block under Approvals, newest first', () => {
    const blocked = {
      ...event,
      id: 'blocked:1',
      outcome: 'blocked' as const,
      hash: null,
      atMs: 9_000,
    };
    const result = buildHistory({
      ...base,
      sent: [local()],
      approvals: [event, blocked],
      logs: [],
    });
    const approvals = filterEntries(result.visible, 'approvals');
    expect(approvals.map((entry) => entry.event?.outcome)).toEqual(['blocked', 'granted']);
    expect(filterEntries(result.visible, 'sent').every((entry) => entry.event === undefined)).toBe(
      true,
    );
  });

  it('keeps other networks and accounts out', () => {
    const result = buildHistory({
      ...base,
      approvals: [
        { ...event, chainId: 1 },
        { ...event, from: stranger },
      ],
      logs: [],
    });
    expect(result.visible).toEqual([]);
  });
});
