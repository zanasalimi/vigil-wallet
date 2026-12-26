import { getAddress } from 'viem';

import { walletIdOf } from '../../test/fakes/wallets';
import type { BookPairing, BookVault, PairingBook } from '../../modules/signer';
import { toBookView, vaultAt, vaultConfigOf } from './signerBook';

const owner = '0x00000000000000000000000000000000000000e1';
const guardian = '0x00000000000000000000000000000000000000b1';
const id = 'AB'.repeat(32);

const pairing: BookPairing = {
  id,
  role: 'owner',
  key: { kind: 'account', index: 1, walletId: walletIdOf(1) },
  own: owner,
  peer: guardian,
  peerLabel: 'Pixel',
  ownerName: 'Savings',
  chainId: '84532',
  cooldownSecs: 172_800,
  expirationSecs: 604_800,
  createdAt: '1700000000',
  restored: false,
};

const pin: BookVault = {
  pairingId: id,
  role: 'owner',
  state: { kind: 'checked' },
  vault: {
    chainId: '84532',
    safe: '0x00000000000000000000000000000000000000a1',
    delay: '0x00000000000000000000000000000000000000d1',
    canceller: '0x00000000000000000000000000000000000000c1',
    guardian,
    owner,
  },
  legacyKey: false,
};

const book: PairingBook = { pairings: [pairing], vaults: [pin], successors: [] };

describe('toBookView', () => {
  it('turns the signer book into the shapes the vault mapping reads', () => {
    const view = toBookView(book);
    expect(view.pairings[0]).toMatchObject({
      role: 'owner',
      peerLabel: 'Pixel',
      ownerName: 'Savings',
      cooldownSecs: 172_800n,
      createdAt: 1_700_000_000n,
    });
    expect(view.pairings[0]?.id).toHaveLength(32);
    expect(view.vaults[0]).toMatchObject({
      role: 'owner',
      state: { kind: 'checked' },
      vault: { chainId: 84532n, safe: pin.vault.safe, delay: pin.vault.delay },
    });
  });

  it('leaves out an entry whose id or number cannot be read instead of failing the list', () => {
    const broken: PairingBook = {
      pairings: [pairing, { ...pairing, id: 'zz' }],
      vaults: [pin, { ...pin, pairingId: 'zz' }, { ...pin, vault: { ...pin.vault, chainId: 'x' } }],
      successors: [],
    };
    const view = toBookView(broken);
    expect(view.pairings).toHaveLength(1);
    expect(view.vaults).toHaveLength(1);
  });
});

describe('vaultAt', () => {
  it('finds a vault and its pairing by the id the screens use, in any letter case', () => {
    const found = vaultAt(book, id.toLowerCase());
    expect(found?.vault).toBe(pin);
    expect(found?.pairing).toBe(pairing);
  });

  it('finds nothing for an unknown id', () => {
    expect(vaultAt(book, 'ff'.repeat(32))).toBeNull();
  });
});

describe('vaultConfigOf', () => {
  it('builds the vault configuration the chain checks are made against', () => {
    expect(vaultConfigOf(pin, pairing)).toEqual({
      chainId: 84532,
      safe: getAddress(pin.vault.safe),
      delay: getAddress(pin.vault.delay),
      canceller: getAddress(pin.vault.canceller),
      owner: getAddress(owner),
      guardian: getAddress(guardian),
      cooldownSecs: 172_800,
      expirationSecs: 604_800,
    });
  });
});
