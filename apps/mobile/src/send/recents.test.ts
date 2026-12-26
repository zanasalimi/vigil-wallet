import type { Address } from 'viem';

import type { Contact, SentRecord } from '../store/persona';
import { recentRecipients, sendCounts, sentWhen } from './recents';

const me: Address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const ana: Address = '0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F';
const bo: Address = '0x3Bd2F0a91c77E4b2D10e8aC5b6F4D2e9a01d19aC';

function sent(overrides: Partial<SentRecord>): SentRecord {
  return {
    hash: '0x01',
    chainId: 11155111,
    from: me,
    to: ana,
    recipientName: null,
    token: null,
    amount: 1n,
    symbol: 'ETH',
    decimals: 18,
    nonce: 0,
    rawTransaction: '0x02',
    sentAtMs: 1,
    kind: 'send',
    replaces: null,
    status: 'confirmed',
    feePaid: null,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
    gasLimit: 21_000n,
    l1FeeBuffer: 0n,
    ...overrides,
  };
}

describe('recentRecipients', () => {
  it('lists each recipient once, newest first', () => {
    const list = recentRecipients(
      [
        sent({ to: bo, sentAtMs: 30 }),
        sent({ to: ana, sentAtMs: 20 }),
        sent({ to: bo, sentAtMs: 10 }),
      ],
      [],
      me,
    );
    expect(list.map((entry) => entry.address)).toEqual([bo, ana]);
  });

  it('compares addresses without regard to case', () => {
    const list = recentRecipients(
      [sent({ to: ana, sentAtMs: 2 }), sent({ to: ana.toLowerCase() as Address, sentAtMs: 1 })],
      [],
      me,
    );
    expect(list).toHaveLength(1);
  });

  it('stops at five', () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      sent({ to: `0x${String(i + 1).padStart(40, '0')}`, sentAtMs: 100 - i }),
    );
    expect(recentRecipients(many, [], me)).toHaveLength(5);
  });

  it('leaves out speed-ups, cancels, revokes, other accounts and sends that never left', () => {
    const list = recentRecipients(
      [
        sent({ to: bo, kind: 'cancel' }),
        sent({ to: bo, kind: 'speed-up' }),
        sent({ to: bo, kind: 'revoke' }),
        sent({ to: bo, from: ana }),
        sent({ to: bo, status: 'not-sent' }),
        sent({ to: bo, status: 'failed' }),
      ],
      [],
      me,
    );
    expect(list).toEqual([]);
  });

  it('names a recipient from the address book first, then the name that was typed', () => {
    const contacts: Contact[] = [{ name: 'Ana', address: ana }];
    const list = recentRecipients(
      [
        sent({ to: ana, recipientName: 'ana.eth', sentAtMs: 2 }),
        sent({ to: bo, recipientName: 'bo.eth' }),
      ],
      contacts,
      me,
    );
    expect(list.map((entry) => entry.name)).toEqual(['Ana', 'bo.eth']);
  });

  it('leaves the name empty when there is none', () => {
    expect(recentRecipients([sent({ to: ana })], [], me)[0]?.name).toBeNull();
  });
});

describe('sentWhen', () => {
  const now = 100 * 86_400_000;
  it.each([
    [0, 'today'],
    [1, 'yesterday'],
    [3, '3 days ago'],
    [8, 'last week'],
    [21, '3 weeks ago'],
    [90, '3 months ago'],
  ])('says %i days back as %s', (days, words) => {
    expect(sentWhen(now - days * 86_400_000 - 1000, now)).toBe(words);
  });
});

describe('sendCounts', () => {
  it('counts real sends from this account to each address, ignoring case and failures', () => {
    const counts = sendCounts(
      [
        sent({ to: ana }),
        sent({ to: ana.toLowerCase() as Address }),
        sent({ to: ana, status: 'failed' }),
        sent({ to: bo }),
      ],
      me,
    );
    expect(counts.get(ana.toLowerCase())).toBe(2);
    expect(counts.get(bo.toLowerCase())).toBe(1);
  });
});
