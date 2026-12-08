import {
  addContact,
  emptyPersona,
  isBackedUp,
  markFileExported,
  markPhraseChecked,
  markPhraseImported,
  recordSend,
  rememberResolution,
  setSentStatus,
  setTokenChoice,
  tokenKey,
  type SentRecord,
} from './persona';

const alice = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const bob = '0x1111111111111111111111111111111111111111';
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as const;

function record(overrides: Partial<SentRecord> = {}): SentRecord {
  return {
    hash: hash(1),
    chainId: 11155111,
    from: alice,
    to: bob,
    recipientName: null,
    token: null,
    amount: 10n ** 17n,
    symbol: 'ETH',
    decimals: 18,
    nonce: 4,
    rawTransaction: '0x02',
    sentAtMs: 1000,
    kind: 'send',
    replaces: null,
    status: 'pending',
    feePaid: null,
    maxFeePerGas: 30n,
    maxPriorityFeePerGas: 2n,
    gasLimit: 21000n,
    l1FeeBuffer: 0n,
    ...overrides,
  };
}

describe('persona reducers', () => {
  it('records a send newest first', () => {
    const data = recordSend(
      recordSend(emptyPersona, record()),
      record({ hash: hash(2), nonce: 5 }),
    );
    expect(data.sent.map((entry) => entry.nonce)).toEqual([5, 4]);
  });

  it('updates the status and fee of one record', () => {
    const data = setSentStatus(recordSend(emptyPersona, record()), hash(1), 'confirmed', 99n);
    expect(data.sent[0]).toMatchObject({ status: 'confirmed', feePaid: 99n });
  });

  it('refuses a contact whose address is already saved, case-insensitively', () => {
    const first = addContact(emptyPersona, { name: 'Mom', address: alice });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = addContact(first.data, {
      name: 'Other',
      address: alice.toLowerCase() as typeof alice,
    });
    expect(second).toEqual({ ok: false, existing: 'Mom' });
  });

  it('keeps ENS resolutions per name and chain mode', () => {
    const data = rememberResolution(emptyPersona, 'ali.eth', alice);
    expect(data.ensLast['ali.eth']).toBe(alice);
  });

  it('stores token choices by chain and address', () => {
    const data = setTokenChoice(emptyPersona, 1, alice, 'shown');
    expect(data.tokenChoices[tokenKey(1, alice.toLowerCase())]).toBe('shown');
  });
});

describe('backup status', () => {
  it('starts with nothing backed up', () => {
    expect(isBackedUp(emptyPersona.backup)).toBe(false);
  });

  it('counts a checked recovery phrase', () => {
    expect(isBackedUp(markPhraseChecked(emptyPersona.backup, 5))).toBe(true);
  });

  it('counts an imported phrase, because the user already holds the words', () => {
    expect(isBackedUp(markPhraseImported(emptyPersona.backup))).toBe(true);
  });

  it('counts an exported backup file', () => {
    expect(isBackedUp(markFileExported(emptyPersona.backup, 9))).toBe(true);
  });

  it('keeps the phrase state when a file is exported and the reverse', () => {
    const both = markFileExported(markPhraseChecked(emptyPersona.backup, 1), 2);
    expect(both.phrase).toEqual({ state: 'checked', atMs: 1 });
    expect(both.file).toEqual({ atMs: 2 });
  });
});
