import { displayVaultName } from '../components/vaultName';
import { summarizeBook, vaultId } from './mapBook';
import type { BookPairing, BookVault, BookView, VaultReading } from './types';

const zero = '0x0000000000000000000000000000000000000000';

function pairing(
  byte: number,
  role: 'owner' | 'guardian',
  ownerName: string,
  peerLabel = 'Sam',
): BookPairing {
  return {
    id: new Uint8Array(32).fill(byte),
    role,
    own: '0xaaaa',
    peer: '0xbbbb',
    peerLabel,
    ownerName,
    cooldownSecs: 172_800n,
    createdAt: 1_700_000_000n,
    restored: false,
  };
}

function vault(
  byte: number,
  role: 'owner' | 'guardian',
  state: BookVault['state'] = { kind: 'checked' },
): BookVault {
  return {
    pairing: new Uint8Array(32).fill(byte),
    role,
    state,
    vault: { chainId: 84532n, safe: `0x${String(byte).padStart(40, '0')}`, delay: '0xd' },
    legacyKey: false,
  };
}

const book = (pairings: BookPairing[], vaults: BookVault[]): BookView => ({
  pairings,
  vaults,
  successors: [],
});

describe('summarizeBook', () => {
  it('names an owned vault by what its owner calls it and a guarded one by its owner', () => {
    const view = book(
      [pairing(1, 'owner', 'Savings', 'Pixel'), pairing(2, 'guardian', 'Savings', 'Ana')],
      [vault(1, 'owner'), vault(2, 'guardian')],
    );
    const { owned, guarded } = summarizeBook(view, new Map());
    expect(owned.map((v) => v.name)).toEqual(['Savings']);
    expect(owned[0]?.peerName).toBe('Pixel');
    expect(owned[0]?.peerAddress).toBe('0xbbbb');
    expect(guarded.map((v) => v.name)).toEqual(["Ana's vault"]);
    expect(guarded[0]?.peerName).toBe('Ana');
    expect(guarded[0]?.role).toBe('guardian');
  });

  it('never draws a hardware model as a guardian or owner name', () => {
    const view = book(
      [
        pairing(1, 'owner', 'Savings', 'sdk_gphone64_x86_64'),
        pairing(2, 'guardian', 'Savings', 'SM-S918B'),
      ],
      [vault(1, 'owner'), vault(2, 'guardian')],
    );
    const { owned, guarded } = summarizeBook(view, new Map());
    expect(owned[0]?.peerName).toBe('Your guardian');
    expect(guarded[0]?.peerName).toBe('The owner');
    expect(guarded[0]?.name).toBe("The owner's vault");
  });

  it('numbers unnamed owned vaults the way the list shows them', () => {
    const view = book(
      [pairing(1, 'owner', ''), pairing(2, 'owner', '')],
      [vault(1, 'owner'), vault(2, 'owner')],
    );
    expect(summarizeBook(view, new Map()).owned.map((v) => v.name)).toEqual([
      'My vault',
      'My vault 2',
    ]);
  });

  it('cleans an untrusted owner label before it is shown', () => {
    const view = book([pairing(2, 'guardian', 'Savings', 'Ana\u202e')], [vault(2, 'guardian')]);
    expect(summarizeBook(view, new Map()).guarded[0]?.name).toBe(
      `${displayVaultName('Ana\u202e')}'s vault`,
    );
  });

  it('says waiting when the last read found a queued withdrawal', () => {
    const view = book([pairing(2, 'guardian', 'Ana')], [vault(2, 'guardian')]);
    const reading: VaultReading = {
      queue: [{ nonce: 3n, value: 10n, to: '0xc', readyAt: 2_000 }],
      readAt: 1_000,
      balance: 5n,
      tokens: [],
    };
    const found = summarizeBook(view, new Map([[vaultId(vault(2, 'guardian')), reading]]));
    expect(found.guarded[0]).toMatchObject({ status: 'waiting', readAt: 1_000, balance: 5n });
  });

  it('marks a vault still being joined and one a new guardian replaced', () => {
    const view = book(
      [pairing(1, 'guardian', 'Ana'), pairing(2, 'guardian', 'Leo')],
      [
        vault(1, 'guardian', { kind: 'provisional' }),
        vault(2, 'guardian', { kind: 'inactive', successor: '0xdead' }),
      ],
    );
    const { guarded } = summarizeBook(view, new Map());
    expect(guarded.map((v) => v.status)).toEqual(['waiting-to-join', 'replaced']);
  });

  it('leaves out a vault that was forgotten', () => {
    const view = book(
      [pairing(1, 'guardian', 'Ana')],
      [vault(1, 'guardian', { kind: 'inactive', successor: zero })],
    );
    expect(summarizeBook(view, new Map()).guarded).toEqual([]);
  });

  it('reads the waiting time in hours from the pairing', () => {
    const view = book([pairing(1, 'owner', 'Savings')], [vault(1, 'owner')]);
    expect(summarizeBook(view, new Map()).owned[0]?.delayHours).toBe(48);
  });
});
