import { analyzeRecipient, type RecipientContext } from './recipient';

const target = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const other = '0x2222222222222222222222222222222222222222';
const now = 1_800_000_000_000;

function context(overrides: Partial<RecipientContext> = {}): RecipientContext {
  return {
    contacts: [],
    recents: [],
    own: [],
    tokenContracts: [],
    code: { kind: 'agree', value: '0x' },
    ens: null,
    clipboardMismatch: null,
    now,
    ...overrides,
  };
}

describe('analyzeRecipient', () => {
  it('calls an address never sent to new', () => {
    expect(analyzeRecipient(target, context())).toMatchObject({
      status: { kind: 'new' },
      cautions: [],
      acknowledgement: false,
      canContinue: true,
    });
  });

  it('recognises a contact and counts past sends', () => {
    const result = analyzeRecipient(
      target,
      context({
        contacts: [{ name: 'Sara', address: target }],
        recents: [{ address: target, lastUsedAt: now - 1000, count: 4 }],
      }),
    );
    expect(result.status).toEqual({ kind: 'known', name: 'Sara', times: 4 });
  });

  it('recognises an own account', () => {
    expect(
      analyzeRecipient(
        target,
        context({ own: [{ address: target.toLowerCase(), name: 'Savings', role: 'other' }] }),
      ).status,
    ).toEqual({ kind: 'own', name: 'Savings', role: 'other' });
  });

  it('names an own vault before calling its Safe a contract, and still passes the caution on', () => {
    const result = analyzeRecipient(
      target,
      context({
        own: [{ address: target, name: 'Savings', role: 'vault', chainId: 84532 }],
        code: { kind: 'agree', value: '0x6080' },
      }),
    );
    expect(result.status).toEqual({ kind: 'own', name: 'Savings', role: 'vault' });
    expect(result.cautions).toContain('recipient_is_contract');
  });

  it('blocks the burn address and the token contract with no way through', () => {
    const burn = analyzeRecipient(`0x${'0'.repeat(40)}`, context());
    expect(burn).toMatchObject({ status: { kind: 'blocked', reason: 'burn' }, canContinue: false });
    const tokenSelf = analyzeRecipient(target, context({ tokenContracts: [target] }));
    expect(tokenSelf).toMatchObject({
      status: { kind: 'blocked', reason: 'token-contract' },
      canContinue: false,
    });
  });

  it('warns about a lookalike of a contact and requires acknowledgement', () => {
    const real = `0x1234${'a'.repeat(32)}5678` as const;
    const fake = `0x1234${'b'.repeat(32)}5678` as const;
    const result = analyzeRecipient(fake, context({ contacts: [{ name: 'Sara', address: real }] }));
    expect(result).toMatchObject({
      status: { kind: 'similar', of: { address: real, label: 'Sara' } },
      cautions: ['address_lookalike'],
      acknowledgement: true,
    });
  });

  it('checks recents and own accounts for lookalikes too', () => {
    const real = `0x1234${'a'.repeat(32)}5678` as const;
    const fake = `0x1234${'b'.repeat(32)}5678` as const;
    expect(
      analyzeRecipient(fake, context({ recents: [{ address: real, lastUsedAt: now, count: 1 }] }))
        .status.kind,
    ).toBe('similar');
    expect(
      analyzeRecipient(fake, context({ own: [{ address: real, name: 'Savings', role: 'other' }] }))
        .status.kind,
    ).toBe('similar');
  });

  it('ranks a lookalike above a contract and keeps both cautions', () => {
    const real = `0x1234${'a'.repeat(32)}5678` as const;
    const fake = `0x1234${'b'.repeat(32)}5678` as const;
    const result = analyzeRecipient(
      fake,
      context({
        contacts: [{ name: 'Sara', address: real }],
        code: { kind: 'agree', value: '0x6001' },
      }),
    );
    expect(result.status.kind).toBe('similar');
    expect(result.cautions).toEqual(['address_lookalike', 'recipient_is_contract']);
  });

  it('warns when a name now points elsewhere', () => {
    const result = analyzeRecipient(
      target,
      context({ ens: { name: 'ali.eth', previous: other, chainRecordMissing: false } }),
    );
    expect(result).toMatchObject({
      status: { kind: 'ens-changed', name: 'ali.eth', previous: other, current: target },
      cautions: ['recipient_name_changed'],
      acknowledgement: false,
    });
  });

  it('does not warn about a name seen for the first time or unchanged', () => {
    expect(
      analyzeRecipient(
        target,
        context({ ens: { name: 'ali.eth', previous: null, chainRecordMissing: false } }),
      ).status.kind,
    ).toBe('new');
    expect(
      analyzeRecipient(
        target,
        context({
          ens: { name: 'ali.eth', previous: target.toLowerCase(), chainRecordMissing: false },
        }),
      ).status.kind,
    ).toBe('new');
  });

  it('flags a contract and an EIP-7702 delegated account differently', () => {
    expect(
      analyzeRecipient(target, context({ code: { kind: 'agree', value: '0x6080' } })),
    ).toMatchObject({
      status: { kind: 'contract' },
      cautions: ['recipient_is_contract'],
    });
    expect(
      analyzeRecipient(
        target,
        context({ code: { kind: 'agree', value: `0xef0100${'ab'.repeat(20)}` } }),
      ),
    ).toMatchObject({ status: { kind: 'delegated' }, cautions: ['recipient_delegated'] });
  });

  it('treats code that only starts like a designator as a contract', () => {
    const result = analyzeRecipient(
      target,
      context({ code: { kind: 'agree', value: `0xef0100${'ab'.repeat(21)}` } }),
    );
    expect(result.cautions).toEqual(['recipient_is_contract']);
  });

  it('adds the sources caution when the two sources disagree about code', () => {
    const result = analyzeRecipient(
      target,
      context({ code: { kind: 'disagree', value: '0x6001' } }),
    );
    expect(result.cautions).toEqual(['sources_disagree', 'recipient_is_contract']);
  });

  it('does not let the user continue when code could not be read', () => {
    expect(analyzeRecipient(target, context({ code: { kind: 'unavailable' } })).canContinue).toBe(
      false,
    );
  });
});

describe('analyzeRecipient details', () => {
  it('gives a blocked recipient no acknowledgement and no cautions', () => {
    expect(analyzeRecipient('0x000000000000000000000000000000000000dEaD', context())).toEqual({
      status: { kind: 'blocked', reason: 'burn' },
      cautions: [],
      acknowledgement: false,
      canContinue: false,
    });
  });

  it('does not call an address a contract when the code could not be read', () => {
    expect(analyzeRecipient(target, context({ code: { kind: 'unavailable' } }))).toEqual({
      status: { kind: 'new' },
      cautions: [],
      acknowledgement: false,
      canContinue: false,
    });
  });

  it('knows a contact that was never sent to', () => {
    expect(
      analyzeRecipient(target, context({ contacts: [{ name: 'Sara', address: target }] })).status,
    ).toEqual({ kind: 'known', name: 'Sara', times: 0 });
  });

  it('knows a recipient that was sent to but never saved', () => {
    expect(
      analyzeRecipient(
        target,
        context({ recents: [{ address: target, lastUsedAt: now - 1000, count: 2 }] }),
      ).status,
    ).toEqual({ kind: 'known', name: 'Sent before', times: 2 });
  });

  it('names a recently used contact in the lookalike warning', () => {
    const saved = '0xabc1111111111111111111111111111111111def';
    const copycat = '0xabc2222222222222222222222222222222222def';
    expect(
      analyzeRecipient(
        copycat as typeof target,
        context({
          contacts: [{ name: 'Sara', address: saved }],
          recents: [{ address: saved, lastUsedAt: now - 1000, count: 1 }],
        }),
      ).status,
    ).toEqual({ kind: 'similar', of: { address: saved, label: 'Sara' } });
  });

  it('puts the clipboard mismatch first, asks for acknowledgement and keeps the caution', () => {
    const result = analyzeRecipient(target, context({ clipboardMismatch: other }));
    expect(result.status).toEqual({ kind: 'clipboard-mismatch', copied: other });
    expect(result.cautions).toContain('clipboard_mismatch');
    expect(result.acknowledgement).toBe(true);
    expect(result.canContinue).toBe(true);
  });

  it('does not let a mismatch hide a blocked address', () => {
    const burn = '0x0000000000000000000000000000000000000000';
    expect(analyzeRecipient(burn, context({ clipboardMismatch: other })).status.kind).toBe(
      'blocked',
    );
  });

  it('keeps the other cautions when there is a mismatch too', () => {
    const result = analyzeRecipient(
      target,
      context({ clipboardMismatch: other, code: { kind: 'agree', value: '0x6001' } }),
    );
    expect(result.cautions).toEqual(
      expect.arrayContaining(['clipboard_mismatch', 'recipient_is_contract']),
    );
  });
});
