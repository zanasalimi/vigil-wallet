import type { PairingBook, PairingsResult } from '../../modules/signer';
import { createBookHandle, emptyBook, guardsAVault, ownsAVault } from './bookStore';

const peer = '0x00000000000000000000000000000000000000b1';
const vault = {
  chainId: '84532',
  safe: '0x00000000000000000000000000000000000000a1',
  delay: '0x00000000000000000000000000000000000000d1',
  canceller: '0x00000000000000000000000000000000000000c1',
  guardian: peer,
  owner: '0x00000000000000000000000000000000000000e1',
};

function bookWith(vaults: PairingBook['vaults']): PairingBook {
  return { pairings: [], vaults, successors: [] };
}

describe('createBookHandle', () => {
  it('starts unread with an empty book', () => {
    const handle = createBookHandle({
      pairings: () => Promise.resolve({ status: 'ok', book: emptyBook }),
    });
    expect(handle.store.get()).toEqual({ status: 'unread', book: emptyBook });
  });

  it('keeps what the signer answered and reports it', async () => {
    const held = bookWith([
      { pairingId: 'aa', role: 'guardian', state: { kind: 'checked' }, vault, legacyKey: false },
    ]);
    const handle = createBookHandle({
      pairings: () => Promise.resolve({ status: 'ok', book: held }),
    });
    const state = await handle.refresh();
    expect(state).toEqual({ status: 'ok', book: held });
    expect(handle.store.get()).toBe(state);
  });

  it('keeps the last good book when a later read fails, and says it failed', async () => {
    const held = bookWith([
      { pairingId: 'aa', role: 'owner', state: { kind: 'checked' }, vault, legacyKey: false },
    ]);
    const answers: PairingsResult[] = [
      { status: 'ok', book: held },
      { status: 'failed', reason: 'locked' },
    ];
    const handle = createBookHandle({
      pairings: () => Promise.resolve(answers.shift() ?? { status: 'failed', reason: 'internal' }),
    });
    await handle.refresh();
    const failed = await handle.refresh();
    expect(failed).toEqual({ status: 'failed', book: held });
  });

  it('treats a native call that throws as a failed read', async () => {
    const handle = createBookHandle({ pairings: () => Promise.reject(new Error('gone')) });
    expect(await handle.refresh()).toEqual({ status: 'failed', book: emptyBook });
  });
});

describe('guardsAVault and ownsAVault', () => {
  it('is true for a live pin of the role and false for a forgotten or handed-over one', () => {
    const live = bookWith([
      {
        pairingId: 'aa',
        role: 'guardian',
        state: { kind: 'provisional' },
        vault,
        legacyKey: false,
      },
    ]);
    const gone = bookWith([
      {
        pairingId: 'bb',
        role: 'guardian',
        state: { kind: 'inactive', successor: peer },
        vault,
        legacyKey: false,
      },
    ]);
    expect(guardsAVault(live)).toBe(true);
    expect(guardsAVault(gone)).toBe(false);
    expect(ownsAVault(live)).toBe(false);
    expect(guardsAVault(emptyBook)).toBe(false);
  });

  it('counts a guardian pairing that has not received its vault yet', () => {
    const paired: PairingBook = {
      pairings: [
        {
          id: 'cc',
          role: 'guardian',
          key: { kind: 'guardian', address: peer, index: 0 },
          own: peer,
          peer: vault.owner,
          peerLabel: 'Ana',
          ownerName: 'Savings',
          chainId: '84532',
          cooldownSecs: 86_400,
          expirationSecs: 604_800,
          createdAt: '1',
          restored: false,
        },
      ],
      vaults: [],
      successors: [],
    };
    expect(guardsAVault(paired)).toBe(true);
    expect(ownsAVault(paired)).toBe(false);
  });
});
