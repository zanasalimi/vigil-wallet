import fc from 'fast-check';

import { emptyPersona, type PersonaData } from './persona';
import { DocumentError, decodeDocument, encodeDocument, type SessionDocument } from './document';
import { defaultSettings } from '../wallet/settings';

const base64 = (text: string) => btoa(text);
const fresh: SessionDocument = { persona: emptyPersona, settings: defaultSettings };

describe('session document', () => {
  it('reads an empty store as a new wallet', () => {
    expect(decodeDocument('')).toEqual(fresh);
  });

  it('reads the empty map the native core seals into a fresh store as a new wallet', () => {
    const emptyCborMap = 'oA==';
    expect(decodeDocument(emptyCborMap)).toEqual(fresh);
  });

  it('drops the filter inserts an older version kept in the persona, which the signer owns now', () => {
    const stored = base64(
      JSON.stringify({
        v: 1,
        persona: { filterKey: 'k', filterInserts: 'bGVnYWN5' },
        settings: {},
      }),
    );
    const { persona } = decodeDocument(stored);
    expect(persona.filterKey).toBe('k');
    expect(Object.keys(persona)).not.toContain('filterInserts');
    expect(atob(encodeDocument({ persona, settings: defaultSettings }))).not.toContain(
      'filterInserts',
    );
  });

  it('round-trips amounts above 2^53 without loss', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 2n ** 256n - 1n }), (amount) => {
        const persona: PersonaData = {
          ...emptyPersona,
          sent: [
            {
              hash: '0x01',
              chainId: 1,
              from: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
              to: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
              recipientName: null,
              token: null,
              amount,
              symbol: 'ETH',
              decimals: 18,
              nonce: 0,
              rawTransaction: '0x02',
              sentAtMs: 1,
              kind: 'send',
              replaces: null,
              status: 'pending',
              feePaid: null,
              maxFeePerGas: amount,
              maxPriorityFeePerGas: 0n,
              gasLimit: 21000n,
              l1FeeBuffer: 0n,
            },
          ],
        };
        const back = decodeDocument(encodeDocument({ persona, settings: defaultSettings }));
        expect(back.persona.sent[0]?.amount).toBe(amount);
        expect(back.persona.sent[0]?.maxFeePerGas).toBe(amount);
      }),
    );
  });

  it('keeps backup status and the auto-lock choice', () => {
    const document: SessionDocument = {
      persona: {
        ...emptyPersona,
        backup: { phrase: { state: 'checked', atMs: 7 }, file: { atMs: 9 } },
      },
      settings: { ...defaultSettings, autoLock: '15m' },
    };
    expect(decodeDocument(encodeDocument(document))).toEqual(document);
  });

  it('fills keys a older document lacks from the defaults', () => {
    const old = base64(JSON.stringify({ v: 1, persona: { historyNoteSeen: true }, settings: {} }));
    const read = decodeDocument(old);
    expect(read.persona.historyNoteSeen).toBe(true);
    expect(read.persona.backup).toEqual(emptyPersona.backup);
    expect(read.settings).toEqual(defaultSettings);
  });

  describe('contact notes', () => {
    const addr = '0x00000000000000000000000000000000000000a1';
    const docWith = (contacts: unknown) =>
      base64(JSON.stringify({ v: 1, persona: { contacts }, settings: {} }));

    it('reads a contact saved before notes existed as one with no note', () => {
      const { persona } = decodeDocument(docWith([{ name: 'Mom', address: addr }]));
      expect(persona.contacts).toEqual([{ name: 'Mom', address: addr }]);
      expect(persona.contacts[0]?.note).toBeUndefined();
    });

    it('keeps a note through a save and a load', () => {
      const contacts = [{ name: 'Cold storage', address: addr, note: 'Ledger' }] as const;
      const back = decodeDocument(
        encodeDocument({ persona: { ...emptyPersona, contacts }, settings: defaultSettings }),
      );
      expect(back.persona.contacts).toEqual(contacts);
    });

    it('refuses a note that is not text', () => {
      expect(() => decodeDocument(docWith([{ name: 'Mom', address: addr, note: 3 }]))).toThrow(
        DocumentError,
      );
    });
  });

  describe('wallet fields', () => {
    const docWith = (persona: unknown) => base64(JSON.stringify({ v: 1, persona, settings: {} }));

    it('starts with no selection, no notices and no restore note', () => {
      expect(emptyPersona.walletSelection).toBeNull();
      expect(emptyPersona.guardianNoticeSeen).toEqual([]);
      expect(emptyPersona.restoreNote).toBeNull();
      expect(decodeDocument(docWith({})).persona.walletSelection).toBeNull();
    });

    it('keeps a stored selection, a notice list and a restore note', () => {
      const persona = {
        walletSelection: {
          selection: {
            kind: 'vault',
            vault: { chainId: 84532, safe: '0x1111111111111111111111111111111111111111' },
          },
          lastWallet: 2,
          lastSigning: 3,
        },
        guardianNoticeSeen: [4, 5],
        restoreNote: 'pending',
      };
      const read = decodeDocument(docWith(persona)).persona;
      expect(read.walletSelection).toEqual(persona.walletSelection);
      expect(read.guardianNoticeSeen).toEqual([4, 5]);
      expect(read.restoreNote).toBe('pending');
    });

    it('round-trips a wallet selection', () => {
      const document: SessionDocument = {
        persona: {
          ...emptyPersona,
          walletSelection: {
            selection: { kind: 'wallet', id: 1 as never },
            lastWallet: 1 as never,
            lastSigning: 1 as never,
          },
          restoreNote: 'seen',
        },
        settings: defaultSettings,
      };
      expect(decodeDocument(encodeDocument(document))).toEqual(document);
    });

    it.each([
      ['a selection that is a string', { walletSelection: 'x' }],
      [
        'a selection with no kind',
        { walletSelection: { selection: {}, lastWallet: 1, lastSigning: 1 } },
      ],
      [
        'a wallet id that is negative',
        {
          walletSelection: { selection: { kind: 'wallet', id: -1 }, lastWallet: 1, lastSigning: 1 },
        },
      ],
      [
        'a wallet id that is a fraction',
        {
          walletSelection: {
            selection: { kind: 'wallet', id: 1.5 },
            lastWallet: 1,
            lastSigning: 1,
          },
        },
      ],
      [
        'a vault with a bad address',
        {
          walletSelection: {
            selection: { kind: 'vault', vault: { chainId: 1, safe: 'nope' } },
            lastWallet: 1,
            lastSigning: 1,
          },
        },
      ],
      ['notices that are not ids', { guardianNoticeSeen: ['a'] }],
      ['a restore note that is unknown', { restoreNote: 'maybe' }],
      ['a restore note that is a number', { restoreNote: 3 }],
      ['an explainer flag that is not a boolean', { walletMenuExplained: 'yes' }],
    ])('refuses %s', (_name, persona) => {
      expect(() => decodeDocument(docWith(persona))).toThrow(DocumentError);
    });
  });

  it.each([
    ['not base64', '%%%'],
    ['not JSON', base64('hello')],
    ['no version', base64('{}')],
    ['a newer version', base64('{"v":2}')],
    ['wrong key type', base64('{"v":1,"persona":{"contacts":"x"},"settings":{}}')],
    ['unknown auto-lock', base64('{"v":1,"persona":{},"settings":{"autoLock":"never"}}')],
    ['unknown mode', base64('{"v":1,"persona":{},"settings":{"mode":"devnet"}}')],
  ])('refuses %s', (_name, input) => {
    expect(() => decodeDocument(input)).toThrow(DocumentError);
  });

  it('keeps a vault record with its block number as a bigint', () => {
    const vaults: PersonaData['vaults'] = [
      {
        config: {
          chainId: 84532,
          safe: '0x00000000000000000000000000000000000000a1',
          delay: '0x00000000000000000000000000000000000000b1',
          canceller: '0x00000000000000000000000000000000000000c1',
          owner: '0x00000000000000000000000000000000000000d1',
          guardian: '0x00000000000000000000000000000000000000e1',
          cooldownSecs: 86_400,
          expirationSecs: 604_800,
        },
        guardianLabel: 'Sara',
        createdBlock: 2n ** 60n,
        createdAtMs: 1,
        watchedAtMs: null,
        queuedHere: [],
        tested: false,
      },
    ];
    const document = { persona: { ...emptyPersona, vaults }, settings: defaultSettings };
    expect(decodeDocument(encodeDocument(document))).toEqual(document);
  });

  it('reads a stored document from before vaults existed as having none', () => {
    const stored = JSON.parse(atob(encodeDocument(fresh))) as { persona: Partial<PersonaData> };
    delete stored.persona.vaults;
    const encoded = btoa(JSON.stringify(stored));
    expect(decodeDocument(encoded).persona.vaults).toEqual([]);
  });

  it('keeps a pending vault with its hash through a restart', () => {
    const pendingVaults: PersonaData['pendingVaults'] = [
      {
        config: {
          chainId: 84532,
          safe: '0x00000000000000000000000000000000000000a1',
          delay: '0x00000000000000000000000000000000000000b1',
          canceller: '0x00000000000000000000000000000000000000c1',
          owner: '0x00000000000000000000000000000000000000d1',
          guardian: '0x00000000000000000000000000000000000000e1',
          cooldownSecs: 86_400,
          expirationSecs: 604_800,
        },
        guardianLabel: 'Sara',
        hash: `0x${'ab'.repeat(32)}`,
        startedAtMs: 7,
      },
    ];
    const document = { persona: { ...emptyPersona, pendingVaults }, settings: defaultSettings };
    expect(decodeDocument(encodeDocument(document))).toEqual(document);
  });

  it('reads a stored document from before pending vaults existed as having none', () => {
    const stored = JSON.parse(atob(encodeDocument(fresh))) as { persona: Partial<PersonaData> };
    delete stored.persona.pendingVaults;
    expect(decodeDocument(btoa(JSON.stringify(stored))).persona.pendingVaults).toEqual([]);
  });
});
