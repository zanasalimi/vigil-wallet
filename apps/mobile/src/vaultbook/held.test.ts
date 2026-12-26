import { adapterDeps } from '../../test/fakes/adapter';
import { fakeSigner } from '../../test/fakes/signer';
import { testAccount } from '../../test/fakes/services';
import { signerAccount, walletIdOf } from '../../test/fakes/wallets';
import { pickOwnerAccount, pickWalletAccount } from './held';

const other = '0x00000000000000000000000000000000000000a2';

function depsWith(accounts: ReturnType<typeof signerAccount>[]) {
  return adapterDeps({ deps: { signer: fakeSigner({ kind: 'unavailable' }, accounts) } });
}

describe('pickOwnerAccount', () => {
  it('takes the first free derived wallet when none is asked for', async () => {
    const deps = depsWith([
      signerAccount(1, testAccount.address, { ownsVault: true }),
      signerAccount(2, other),
    ]);
    expect(await pickOwnerAccount(deps)).toEqual({ walletId: walletIdOf(2), address: other });
  });

  it('takes the wallet asked for when it is free', async () => {
    const deps = depsWith([signerAccount(1, testAccount.address), signerAccount(2, other)]);
    expect((await pickOwnerAccount(deps, walletIdOf(2)))?.walletId).toBe(walletIdOf(2));
  });

  it('refuses a wallet that already owns a vault, or is not derived, instead of picking another', async () => {
    const deps = depsWith([
      signerAccount(1, testAccount.address),
      signerAccount(2, other, { ownsVault: true }),
      signerAccount(3, '0x00000000000000000000000000000000000000a3', { kind: 'imported' }),
    ]);
    expect(await pickOwnerAccount(deps, walletIdOf(2))).toBeNull();
    expect(await pickOwnerAccount(deps, walletIdOf(3))).toBeNull();
  });
});

describe('pickWalletAccount', () => {
  it('pays from the wallet asked for, and never from another one', async () => {
    const deps = depsWith([signerAccount(1, testAccount.address), signerAccount(2, other)]);
    expect((await pickWalletAccount(deps, walletIdOf(2)))?.address).toBe(other);
    expect((await pickWalletAccount(deps))?.walletId).toBe(walletIdOf(1));
    expect(await pickWalletAccount(deps, walletIdOf(9))).toBeNull();
  });
});
