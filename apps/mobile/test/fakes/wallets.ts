import type { WalletsResult } from '../../modules/signer';
import type { SignerAccount, WalletId } from '../../src/signing/signer';

/** A wallet id for a test; the number is the creation serial the signer would give. */
export const walletIdOf = (serial: number): WalletId => serial as WalletId;

/** A signing wallet from the recovery phrase, as the signer lists it. */
export function signerAccount(
  serial: number,
  address: SignerAccount['address'],
  overrides: Partial<SignerAccount> = {},
): SignerAccount {
  return {
    walletId: walletIdOf(serial),
    address,
    name: serial === 0 ? 'Main' : `Wallet ${String(serial + 1)}`,
    kind: 'derived',
    ownsVault: false,
    accountIndex: serial,
    ...overrides,
  };
}

/** What `wallets()` answers for a signer holding one wallet from the recovery phrase. */
export function mainWallets(address: string): WalletsResult {
  return {
    status: 'ok',
    wallets: [
      {
        id: walletIdOf(0),
        kind: 'derived',
        name: 'Main',
        address,
        canSign: true,
        ownsVault: false,
        accountIndex: 0,
      },
    ],
    limit: 8,
    keysExhausted: false,
    discoveryPending: false,
    backupStale: false,
    unlisted: 0,
  };
}
