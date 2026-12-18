import { walletIdOf } from '../../test/fakes/wallets';
import { scanSigningWallets } from './scanAll';

const accounts = [
  { walletId: walletIdOf(0) },
  { walletId: walletIdOf(1) },
  { walletId: walletIdOf(2) },
];

describe('scanSigningWallets', () => {
  it('scans every signing wallet, not only the one on screen', async () => {
    const scanned: number[] = [];
    await scanSigningWallets(accounts, (account) => ({
      load: () => {
        scanned.push(Number(account.walletId));
        return Promise.resolve();
      },
    }));
    expect(scanned).toEqual([0, 1, 2]);
  });

  it('keeps scanning the other wallets when one scan fails', async () => {
    const scanned: number[] = [];
    await scanSigningWallets(accounts, (account) => ({
      load: () => {
        scanned.push(Number(account.walletId));
        return account.walletId === walletIdOf(0)
          ? Promise.reject(new Error('offline'))
          : Promise.resolve();
      },
    }));
    expect(scanned).toEqual([0, 1, 2]);
  });
});
