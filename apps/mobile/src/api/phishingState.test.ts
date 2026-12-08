import { PhishingList, type PhishingPage, type PhishingSource } from '../walletconnect/phishing';
import { createPhishingState } from './phishingState';

const page = (overrides: Partial<PhishingPage> = {}): PhishingPage => ({
  blockAdd: ['bad.example'],
  blockRemove: [],
  allowAdd: [],
  allowRemove: [],
  next: '10',
  hasMore: false,
  sourceUpdatedAt: 1_800_000_000,
  ...overrides,
});

describe('createPhishingState', () => {
  it('starts from the bundled snapshot and replaces it after a verified sync', async () => {
    const bundled = PhishingList.fromSnapshot({
      block: ['old.example'],
      allow: [],
      cursor: '1',
      sourceUpdatedAt: 1_700_000_000,
    });
    const source: PhishingSource = { fetchPage: () => Promise.resolve(page()) };
    const state = createPhishingState({ source, bundled });
    expect(state.store.get().check('old.example')).toBe('blocked');
    await state.refresh();
    expect(state.store.get().check('bad.example')).toBe('blocked');
    expect(state.store.get().cursor).toBe('10');
  });

  it('keeps what it has when the source fails', async () => {
    const bundled = PhishingList.empty();
    const source: PhishingSource = { fetchPage: () => Promise.reject(new Error('unverified')) };
    const state = createPhishingState({ source, bundled });
    await state.refresh();
    expect(state.store.get()).toBe(bundled);
  });

  it('runs one sync at a time', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const source: PhishingSource = {
      fetchPage: () => {
        calls += 1;
        return new Promise((resolve) => {
          release = () => {
            resolve(page());
          };
        });
      },
    };
    const state = createPhishingState({ source, bundled: PhishingList.empty() });
    const first = state.refresh();
    const second = state.refresh();
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    expect(calls).toBe(1);
  });
});
