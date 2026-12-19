import type { Address } from 'viem';

import type { VaultRecord } from '../vaults/types';
import {
  addContact,
  maxContactName,
  maxContactNote,
  removeContact,
  updateContact,
  emptyPersona,
  isBackedUp,
  markFileExported,
  markPhraseChecked,
  markPhraseImported,
  recordApproval,
  recordSend,
  rememberResolution,
  markGuardianNoticeSeen,
  rpcUrlsByChain,
  markWalletMenuExplained,
  setRestoreNote,
  setWalletSelection,
  saveVault,
  setRpcUrl,
  setPendingVault,
  clearPendingVault,
  updateVault,
  setApprovalStatus,
  setSentStatus,
  maxApprovalEvents,
  type ApprovalEvent,
  removeDiscovered,
  type PersonaData,
  setTokenChoice,
  toggleStar,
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
    const second = addContact(first.data, { name: 'Other', address: alice.toLowerCase() });
    expect(second).toEqual({ ok: false, error: { kind: 'duplicate', existing: 'Mom' } });
  });

  it('adds a contact with a trimmed, single-spaced name and the checksum address', () => {
    const result = addContact(emptyPersona, {
      name: '  Coinbase   deposit ',
      address: alice.toLowerCase(),
      note: '  your exchange ',
    });
    expect(result).toEqual({
      ok: true,
      data: {
        ...emptyPersona,
        contacts: [{ name: 'Coinbase deposit', address: alice, note: 'your exchange' }],
      },
    });
  });

  it('leaves the note off when it is blank', () => {
    const result = addContact(emptyPersona, { name: 'Mom', address: alice, note: '   ' });
    expect(result.ok && result.data.contacts[0]).toEqual({ name: 'Mom', address: alice });
  });

  it('strips invisible and direction-changing characters from a name and a note', () => {
    const result = addContact(emptyPersona, {
      name: '\u202EMom\u200B \u2066Smith\u2069\uFEFF',
      address: alice,
      note: 'a\u200Db\u202Ac\tnote',
    });
    expect(result.ok && result.data.contacts[0]).toEqual({
      name: 'Mom Smith',
      address: alice,
      note: 'abc note',
    });
  });

  it('counts a name made only of invisible characters as empty', () => {
    expect(addContact(emptyPersona, { name: '\u200B\u202E\uFEFF', address: alice })).toEqual({
      ok: false,
      error: { kind: 'name-empty' },
    });
  });

  it('measures the limit after the invisible characters are gone', () => {
    const padded = 'x'.repeat(maxContactName) + '\u200B'.repeat(10);
    expect(addContact(emptyPersona, { name: padded, address: alice }).ok).toBe(true);
  });

  it('refuses an empty name, one over the limit and a note over the limit', () => {
    expect(addContact(emptyPersona, { name: '  ', address: alice })).toEqual({
      ok: false,
      error: { kind: 'name-empty' },
    });
    expect(
      addContact(emptyPersona, { name: 'x'.repeat(maxContactName + 1), address: alice }),
    ).toEqual({ ok: false, error: { kind: 'name-too-long' } });
    expect(addContact(emptyPersona, { name: 'x'.repeat(maxContactName), address: alice }).ok).toBe(
      true,
    );
    expect(
      addContact(emptyPersona, {
        name: 'Mom',
        address: alice,
        note: 'x'.repeat(maxContactNote + 1),
      }),
    ).toEqual({ ok: false, error: { kind: 'note-too-long' } });
  });

  it('counts the name in characters people see, not in code units', () => {
    const emoji = '\u{1F600}'.repeat(maxContactName);
    expect(addContact(emptyPersona, { name: emoji, address: alice }).ok).toBe(true);
  });

  it('refuses an address that is not valid or whose checksum is wrong', () => {
    const bad = { kind: 'bad-address' };
    expect(addContact(emptyPersona, { name: 'Mom', address: '0x12' })).toEqual({
      ok: false,
      error: bad,
    });
    const wrongCase = alice.slice(0, -1) + (alice.endsWith('d') ? 'D' : 'd');
    expect(addContact(emptyPersona, { name: 'Mom', address: wrongCase })).toEqual({
      ok: false,
      error: bad,
    });
  });

  describe('updateContact', () => {
    const saved = (): PersonaData => {
      const result = addContact(emptyPersona, { name: 'Mom', address: alice, note: 'home' });
      if (!result.ok) throw new Error('setup');
      return result.data;
    };

    it('changes the name and note of the contact at that address, in place', () => {
      const result = updateContact(saved(), alice.toLowerCase(), { name: ' Mum ', note: '' });
      expect(result).toEqual({
        ok: true,
        data: { ...emptyPersona, contacts: [{ name: 'Mum', address: alice }] },
      });
    });

    it('applies the same name and note rules as adding', () => {
      expect(updateContact(saved(), alice, { name: '' })).toEqual({
        ok: false,
        error: { kind: 'name-empty' },
      });
      expect(updateContact(saved(), alice, { name: 'x'.repeat(25) })).toEqual({
        ok: false,
        error: { kind: 'name-too-long' },
      });
    });

    it('reports a contact that is not there', () => {
      expect(updateContact(emptyPersona, alice, { name: 'Mom' })).toEqual({
        ok: false,
        error: { kind: 'missing' },
      });
    });
  });

  describe('removeContact', () => {
    it('takes the contact out whatever the case of the address', () => {
      const added = addContact(emptyPersona, { name: 'Mom', address: alice });
      if (!added.ok) throw new Error('setup');
      expect(removeContact(added.data, alice.toLowerCase())).toEqual(emptyPersona);
    });

    it('leaves the data as it was when the address is not saved', () => {
      expect(removeContact(emptyPersona, alice)).toBe(emptyPersona);
    });
  });

  it('writes the same shape whichever persona holds the contact', () => {
    // The decoy persona runs this same code on its own data, so a saved contact looks alike in both.
    const real = addContact(emptyPersona, { name: 'Mom', address: alice, note: 'home' });
    const decoy = addContact({ ...emptyPersona }, { name: 'Mom', address: alice, note: 'home' });
    expect(real).toEqual(decoy);
    expect(real.ok && Object.keys(real.data)).toEqual(Object.keys(emptyPersona));
  });

  it('keeps ENS resolutions per name and chain mode', () => {
    const data = rememberResolution(emptyPersona, 'ali.eth', alice);
    expect(data.ensLast['ali.eth']).toBe(alice);
  });

  it('stores token choices by chain and address', () => {
    const data = setTokenChoice(emptyPersona, 1, alice, 'shown');
    expect(data.tokenChoices[tokenKey(1, alice.toLowerCase())]).toBe('shown');
  });

  it('stars and unstars a token, the native coin included', () => {
    const starred = toggleStar(toggleStar(emptyPersona, 1, alice), 1, null);
    expect(starred.starred).toEqual([tokenKey(1, alice), tokenKey(1, 'native')]);
    expect(toggleStar(starred, 1, alice).starred).toEqual([tokenKey(1, 'native')]);
  });

  it('removes an added token with its choice and star', () => {
    const added: PersonaData = {
      ...toggleStar(setTokenChoice(emptyPersona, 1, alice, 'hidden'), 1, alice),
      discovered: [{ chainId: 1, address: alice, symbol: 'PEPE', name: 'Pepe', decimals: 18 }],
    };
    const gone = removeDiscovered(added, 1, alice);
    expect(gone.discovered).toEqual([]);
    expect(gone.tokenChoices).toEqual({});
    expect(gone.starred).toEqual([]);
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

describe('vault records', () => {
  const record = (
    guardianLabel: string,
    safe: Address = '0x00000000000000000000000000000000000000a1',
  ): VaultRecord => ({
    config: {
      chainId: 84532,
      safe,
      delay: '0x00000000000000000000000000000000000000b1',
      canceller: '0x00000000000000000000000000000000000000c1',
      owner: '0x00000000000000000000000000000000000000d1',
      guardian: '0x00000000000000000000000000000000000000e1',
      cooldownSecs: 86_400,
      expirationSecs: 604_800,
    },
    guardianLabel,
    createdBlock: 5n,
    createdAtMs: 1,
    watchedAtMs: null,
    queuedHere: [],
    tested: false,
  });

  it('replaces the record of the same Safe instead of adding a second one', () => {
    const once = saveVault(emptyPersona, record('first'));
    const twice = saveVault(once, record('second', '0x00000000000000000000000000000000000000A1'));
    expect(twice.vaults.map((entry) => entry.guardianLabel)).toEqual(['second']);
  });

  it('changes only the vault with the given Safe', () => {
    const data = saveVault(
      saveVault(emptyPersona, record('a')),
      record('b', '0x00000000000000000000000000000000000000a2'),
    );
    const changed = updateVault(data, '0x00000000000000000000000000000000000000a2', (entry) => ({
      ...entry,
      tested: true,
    }));
    expect(changed.vaults.map((entry) => entry.tested)).toEqual([false, true]);
  });
});

describe('pending vaults', () => {
  const pending = (safe: string, hash: `0x${string}` | null) => ({
    config: {
      chainId: 84532,
      safe: safe as Address,
      delay: bob as Address,
      canceller: bob as Address,
      owner: alice as Address,
      guardian: bob as Address,
      cooldownSecs: 86_400,
      expirationSecs: 604_800,
    },
    guardianLabel: 'Sara',
    hash,
    startedAtMs: 1,
  });

  it('starts empty', () => {
    expect(emptyPersona.pendingVaults).toEqual([]);
  });

  it('keeps one entry per Safe and compares addresses without case', () => {
    const first = setPendingVault(emptyPersona, pending(bob, null));
    const second = setPendingVault(first, pending(bob.toUpperCase().replace('0X', '0x'), hash(1)));
    expect(second.pendingVaults.map((entry) => entry.hash)).toEqual([hash(1)]);
  });

  it('forgets an entry once it is handled', () => {
    const set = setPendingVault(emptyPersona, pending(bob, hash(1)));
    expect(clearPendingVault(set, bob.toUpperCase().replace('0X', '0x')).pendingVaults).toEqual([]);
    expect(clearPendingVault(set, alice).pendingVaults).toHaveLength(1);
  });
});

describe('own node address', () => {
  it('sets one per network and clears it again', () => {
    const set = setRpcUrl(emptyPersona, 11155111, 'https://mine.example.org');
    expect(rpcUrlsByChain(set)).toEqual({ 11155111: 'https://mine.example.org' });
    expect(rpcUrlsByChain(setRpcUrl(set, 11155111, null))).toEqual({});
  });

  it('leaves the other networks alone', () => {
    const set = setRpcUrl(
      setRpcUrl(emptyPersona, 1, 'https://a.example'),
      84532,
      'https://b.example',
    );
    expect(rpcUrlsByChain(setRpcUrl(set, 1, null))).toEqual({ 84532: 'https://b.example' });
  });

  describe('wallet fields', () => {
    it('stores the selection without touching anything else', () => {
      const next = { selection: { kind: 'wallet', id: 2 }, lastWallet: 2, lastSigning: 2 } as never;
      const set = setWalletSelection(emptyPersona, next);
      expect(set.walletSelection).toBe(next);
      expect({ ...set, walletSelection: null }).toEqual(emptyPersona);
    });

    it('says a guardian notice once for each wallet', () => {
      const once = markGuardianNoticeSeen(emptyPersona, 4);
      expect(once.guardianNoticeSeen).toEqual([4]);
      expect(markGuardianNoticeSeen(once, 4)).toBe(once);
      expect(markGuardianNoticeSeen(once, 5).guardianNoticeSeen).toEqual([4, 5]);
    });

    it('closes the restore note only after it was pending', () => {
      expect(setRestoreNote(emptyPersona, 'seen').restoreNote).toBeNull();
      expect(emptyPersona.walletMenuExplained).toBe(false);
      const explained = markWalletMenuExplained(emptyPersona);
      expect(explained.walletMenuExplained).toBe(true);
      expect(markWalletMenuExplained(explained)).toBe(explained);
      const pending = setRestoreNote(emptyPersona, 'pending');
      expect(pending.restoreNote).toBe('pending');
      expect(setRestoreNote(pending, 'seen').restoreNote).toBe('seen');
    });
  });
});

describe('approval log', () => {
  const event = {
    id: 'a',
    outcome: 'granted',
    status: 'pending',
    feePaid: null,
  } as ApprovalEvent;

  it('keeps the newest first and no more than the cap', () => {
    let data = emptyPersona;
    for (let at = 0; at < maxApprovalEvents + 5; at += 1) {
      data = recordApproval(data, { ...event, id: String(at) });
    }
    expect(data.approvalLog).toHaveLength(maxApprovalEvents);
    expect(data.approvalLog[0]?.id).toBe(String(maxApprovalEvents + 4));
  });

  it('settles one event by id and keeps the fee it learned', () => {
    const data = setApprovalStatus(recordApproval(emptyPersona, event), 'a', 'confirmed', 7n);
    expect(data.approvalLog[0]).toMatchObject({ status: 'confirmed', feePaid: 7n });
  });

  it('starts empty for a persona stored before the log existed', () => {
    expect(emptyPersona.approvalLog).toEqual([]);
  });
});
