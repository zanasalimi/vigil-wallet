import { walletNoticeSpecs, type WalletNoticeInput } from './walletNotices';

const base: WalletNoticeInput = {
  unlisted: 0,
  limit: 8,
  discoveryPending: false,
  discoveryWaited: false,
  offline: false,
  restoreNote: null,
};

describe('walletNoticeSpecs', () => {
  it('says nothing when there is nothing to say', () => {
    expect(walletNoticeSpecs(base)).toEqual([]);
  });

  it('counts the imported keys that do not fit, with a warning that cannot be closed', () => {
    const [one] = walletNoticeSpecs({ ...base, unlisted: 1 });
    expect(one).toMatchObject({
      id: 'wallet-unlisted',
      variant: 'warning',
      title: "An imported key isn't shown",
      action: { label: 'Choose a wallet to remove', kind: 'choose-remove' },
    });
    expect(one?.dismiss).toBeUndefined();
    expect(one?.message).toContain('1 imported key that');
    const [many] = walletNoticeSpecs({ ...base, unlisted: 3 });
    expect(many?.title).toBe("Some imported keys aren't shown");
    expect(many?.message).toContain("3 imported keys that don't fit in your 8 wallets");
  });

  it('waits quietly for discovery, then says so after 10 s or when offline', () => {
    expect(walletNoticeSpecs({ ...base, discoveryPending: true })).toEqual([]);
    for (const wait of [{ discoveryWaited: true }, { offline: true }]) {
      const [notice] = walletNoticeSpecs({ ...base, discoveryPending: true, ...wait });
      expect(notice).toMatchObject({
        id: 'wallet-discovery',
        variant: 'info',
        title: 'Looking for your other wallets',
      });
      expect(notice?.action).toBeUndefined();
    }
  });

  it('shows the restore note once, dismissible, only while it is pending', () => {
    const [note] = walletNoticeSpecs({ ...base, restoreNote: 'pending' });
    expect(note).toMatchObject({
      id: 'wallet-restore',
      variant: 'info',
      title: 'Vigil looked at your first 16 wallets',
      dismiss: 'restore-note',
    });
    expect(walletNoticeSpecs({ ...base, restoreNote: 'seen' })).toEqual([]);
  });

  it('puts what needs an action first', () => {
    const ids = walletNoticeSpecs({
      ...base,
      unlisted: 1,
      discoveryPending: true,
      offline: true,
      restoreNote: 'pending',
    }).map((spec) => spec.id);
    expect(ids).toEqual(['wallet-unlisted', 'wallet-discovery', 'wallet-restore']);
  });
});
