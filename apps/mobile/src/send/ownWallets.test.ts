import type { Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import type { WalletsState } from '../wallet/useWallets';
import { ownNameFor, ownWalletsOf } from './ownWallets';

const wallet = (serial: number, kind: Wallet['kind'], name: string): Wallet => ({
  id: walletIdOf(serial),
  kind,
  name,
  address: `0x${String(serial).repeat(40)}`,
  canSign: kind !== 'watch',
  ownsVault: false,
  accountIndex: kind === 'derived' ? serial : null,
});
const sender = { walletId: walletIdOf(1), address: `0x${'1'.repeat(40)}` as const, name: 'Main' };
const ready = (wallets: Wallet[]): WalletsState => ({
  status: 'ready',
  wallets,
  limit: 8,
  keysExhausted: false,
  discoveryPending: false,
  backupStale: false,
  unlisted: 0,
});

describe('ownWalletsOf', () => {
  it('tells the sender from the other wallets and the watched ones', () => {
    const list = ownWalletsOf(
      ready([
        wallet(1, 'derived', 'Main'),
        wallet(2, 'imported', 'Old'),
        wallet(3, 'watch', 'Vit'),
      ]),
      sender,
    );
    expect(list.map((entry) => [entry.name, entry.role])).toEqual([
      ['Main', 'sender'],
      ['Old', 'other'],
      ['Vit', 'watch'],
    ]);
  });

  it('knows only the sender until the list is read', () => {
    expect(ownWalletsOf({ status: 'loading' }, sender)).toEqual([
      { name: 'Main', address: sender.address, role: 'sender' },
    ]);
  });

  it('lists the vaults this persona owns, each with the one network it lives on', () => {
    const safe = `0x${'9'.repeat(40)}` as const;
    const list = ownWalletsOf(ready([wallet(1, 'derived', 'Main')]), sender, [
      { name: 'Savings', vault: { chainId: 84532, safe } },
    ]);
    expect(list).toContainEqual({ name: 'Savings', address: safe, role: 'vault', chainId: 84532 });
  });
});

describe('ownNameFor', () => {
  const safe = '0x00000000000000000000000000000000000000Aa';
  const own = ownWalletsOf(ready([wallet(1, 'derived', 'Main')]), sender, [
    { name: 'Cancel test', vault: { chainId: 84532, safe } },
  ]);

  it('names a wallet on this phone whatever the case of the address', () => {
    expect(ownNameFor(own, safe.toLowerCase(), 84532)).toBe('Cancel test');
    expect(ownNameFor(own, sender.address, 1)).toBe('Main');
  });

  it('does not call an address a vault on a network the vault is not on', () => {
    expect(ownNameFor(own, safe, 1)).toBeNull();
  });

  it('has no name for anyone else', () => {
    expect(ownNameFor(own, `0x${'9'.repeat(40)}`, 84532)).toBeNull();
  });
});
