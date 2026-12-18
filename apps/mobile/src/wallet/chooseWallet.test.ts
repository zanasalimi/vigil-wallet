import type { Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import { chooseNote, eligibleFor, ownerEmptyCase, soleEligible } from './chooseWallet';

const wallet = (serial: number, overrides: Partial<Wallet> = {}): Wallet => ({
  id: walletIdOf(serial),
  kind: 'derived',
  name: `W${String(serial)}`,
  address: `0x${String(serial).repeat(40)}`,
  canSign: true,
  ownsVault: false,
  accountIndex: serial - 1,
  ...overrides,
});
const list = [
  wallet(1),
  wallet(2, { kind: 'imported', accountIndex: null }),
  wallet(3, { kind: 'watch', canSign: false, accountIndex: null }),
  wallet(4, { ownsVault: true }),
];

describe('eligibleFor', () => {
  it.each(['send', 'connect', 'payer'] as const)(
    '%s lists derived and imported wallets only',
    (variant) => {
      expect(eligibleFor(variant, list).map((w) => w.name)).toEqual(['W1', 'W2', 'W4']);
    },
  );

  it('owner lists derived wallets that own no vault yet', () => {
    expect(eligibleFor('owner', list).map((w) => w.name)).toEqual(['W1']);
  });

  it('remove lists what the core would not refuse', () => {
    expect(eligibleFor('remove', list).map((w) => w.name)).toEqual(['W1', 'W2', 'W3']);
    expect(eligibleFor('remove', [wallet(1)])).toEqual([]);
  });
});

describe('soleEligible', () => {
  it('names the one wallet so the picker can be skipped, and nothing when there are two or none', () => {
    expect(soleEligible('owner', list)?.name).toBe('W1');
    expect(soleEligible('send', list)).toBeNull();
    expect(soleEligible('owner', [wallet(1, { ownsVault: true })])).toBeNull();
  });
});

describe('chooseNote', () => {
  it('says who is missing, and only when someone is', () => {
    expect(chooseNote('send', list)).toBe("Watch-only wallets can't be used here.");
    expect(chooseNote('send', [wallet(1)])).toBeNull();
    expect(chooseNote('owner', list)).toContain('Only wallets made from your recovery phrase');
    expect(chooseNote('owner', [wallet(1)])).toBeNull();
    expect(chooseNote('remove', list)).toContain("can't be removed");
  });
});

describe('ownerEmptyCase', () => {
  it('tells room, full and keys used up apart', () => {
    expect(ownerEmptyCase(8, 8, false)).toBe('full');
    expect(ownerEmptyCase(3, 8, false)).toBe('room');
    expect(ownerEmptyCase(3, 8, true)).toBe('exhausted');
  });
});
