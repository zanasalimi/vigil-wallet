import type { PairingBook } from '../../modules/signer';
import type { Vault } from '../vault/vault';
import { createStore, type Store } from '../store/store';

export const emptyBook: PairingBook = { pairings: [], vaults: [], successors: [] };

/**
 * `unread` before the signer has answered, `failed` when the last read did not work. The book
 * in either case is the last one read, so a read that fails never makes the phone forget a vault.
 */
export interface BookState {
  status: 'unread' | 'ok' | 'failed';
  book: PairingBook;
}

/** The pairing book as the open persona last read it from the signer, and how to read it again. */
export interface BookHandle {
  store: Store<BookState>;
  refresh: () => Promise<BookState>;
}

/**
 * The signer's book is read through an asynchronous call, so screens that need a synchronous
 * answer, such as whether this phone guards a vault, read this copy instead. It is made for one
 * unlocked session and dropped with it, so nothing read under one persona survives into the next.
 */
export function createBookHandle(signer: Pick<Vault, 'pairings'>): BookHandle {
  const store = createStore<BookState>({ status: 'unread', book: emptyBook });
  return {
    store,
    async refresh() {
      let next: BookState;
      try {
        const read = await signer.pairings();
        next =
          read.status === 'ok'
            ? { status: 'ok', book: read.book }
            : { status: 'failed', book: store.get().book };
      } catch {
        next = { status: 'failed', book: store.get().book };
      }
      store.set(next);
      return next;
    },
  };
}

const live = (state: { kind: string }): boolean => state.kind !== 'inactive';

/**
 * Whether this persona guards a vault, which makes its guardian words matter. A guardian pairing
 * that has not yet received its vault counts: the other person already relies on this phone.
 */
export function guardsAVault(book: PairingBook): boolean {
  return (
    book.vaults.some((entry) => entry.role === 'guardian' && live(entry.state)) ||
    book.pairings.some(
      (pairing) =>
        pairing.role === 'guardian' && !book.vaults.some((entry) => entry.pairingId === pairing.id),
    )
  );
}

/** Who this phone guards for, once each, for the Settings line under Guardian key. */
export function guardedNames(book: PairingBook): string[] {
  const names = book.pairings
    .filter((pairing) => pairing.role === 'guardian')
    .map((pairing) => pairing.peerLabel);
  return [...new Set(names)];
}

export function ownsAVault(book: PairingBook): boolean {
  return book.vaults.some((entry) => entry.role === 'owner' && live(entry.state));
}
