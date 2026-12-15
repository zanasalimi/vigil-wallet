import type { SentRecord } from '../store/persona';
import { maxRevokedShown, revokedItems } from './revoked';

const record = (overrides: Partial<SentRecord>): SentRecord => ({
  hash: '0x01',
  chainId: 11155111,
  from: '0x0000000000000000000000000000000000000001',
  to: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
  recipientName: null,
  token: null,
  amount: 0n,
  symbol: 'USDC',
  decimals: 0,
  nonce: 1,
  rawTransaction: '0x',
  sentAtMs: 1,
  kind: 'revoke',
  replaces: null,
  status: 'confirmed',
  feePaid: null,
  maxFeePerGas: 1n,
  maxPriorityFeePerGas: 1n,
  gasLimit: 1n,
  l1FeeBuffer: 0n,
  ...overrides,
});

describe('revokedItems', () => {
  it('lists confirmed revokes, newest first', () => {
    const items = revokedItems([
      record({ hash: '0x01', sentAtMs: 1 }),
      record({ hash: '0x02', sentAtMs: 9 }),
    ]);
    expect(items.map((item) => item.key)).toEqual(['0x02', '0x01']);
  });

  it('leaves out sends, and revokes that are pending, failed or replaced', () => {
    expect(
      revokedItems([
        record({ kind: 'send' }),
        record({ status: 'pending' }),
        record({ status: 'failed' }),
        record({ status: 'replaced' }),
      ]),
    ).toEqual([]);
  });

  it('shows no more than a screenful', () => {
    const many = Array.from({ length: maxRevokedShown + 5 }, (_, at) =>
      record({ hash: `0x${String(at)}`, sentAtMs: at }),
    );
    expect(revokedItems(many)).toHaveLength(maxRevokedShown);
  });
});
