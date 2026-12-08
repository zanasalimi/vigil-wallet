import { createStore, type Store } from '../store/store';
import { PhishingList, syncPhishingList, type PhishingSource } from '../walletconnect/phishing';

export interface PhishingState {
  store: Store<PhishingList>;
  /** Brings the list up to date. A failed sync leaves the list as it was. */
  refresh(): Promise<void>;
}

/** The lists WalletConnect checks dapps against: bundled at first, then synced from the backend. */
export function createPhishingState(deps: {
  source: PhishingSource;
  bundled: PhishingList;
}): PhishingState {
  const store = createStore(deps.bundled);
  let running: Promise<void> | null = null;
  return {
    store,
    refresh() {
      running ??= syncPhishingList(store.get(), deps.source)
        .then((list) => {
          store.set(list);
        })
        .finally(() => {
          running = null;
        });
      return running;
    },
  };
}
