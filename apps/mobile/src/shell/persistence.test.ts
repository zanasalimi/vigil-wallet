import { decodeDocument } from '../store/document';
import { defaultSettings } from '../wallet/settings';
import { emptyPersona } from '../store/persona';
import { createSessionStores } from './persistence';

const doc = { persona: emptyPersona, settings: defaultSettings };

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('session stores', () => {
  it('starts from the opened document and writes nothing until something changes', async () => {
    const seal = jest.fn(() => Promise.resolve());
    const stores = createSessionStores(doc, seal, jest.fn());
    expect(stores.persona.get()).toBe(emptyPersona);
    await jest.advanceTimersByTimeAsync(1000);
    expect(seal).not.toHaveBeenCalled();
  });

  it('seals once for a burst of changes, with the latest data of both stores', async () => {
    const seal = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
    const stores = createSessionStores(doc, seal, jest.fn());
    stores.persona.set((data) => ({ ...data, historyNoteSeen: true }));
    stores.settings.set((value) => ({ ...value, autoLock: '5m' }));
    stores.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
    await jest.advanceTimersByTimeAsync(1000);
    expect(seal).toHaveBeenCalledTimes(1);
    const written = decodeDocument(seal.mock.calls[0]?.[0] ?? '');
    expect(written.persona.historyNoteSeen).toBe(true);
    expect(written.persona.receiveBackupSheetSeen).toBe(true);
    expect(written.settings.autoLock).toBe('5m');
  });

  it('flush writes pending changes at once and waits for them', async () => {
    let finish = (): void => undefined;
    const seal = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const stores = createSessionStores(doc, seal, jest.fn());
    stores.persona.set((data) => ({ ...data, historyNoteSeen: true }));
    let done = false;
    void stores.flush().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(seal).toHaveBeenCalledTimes(1);
    expect(done).toBe(false);
    finish();
    await jest.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it('keeps writes in order when one is still running', async () => {
    const order: string[] = [];
    const seal = jest.fn((document: string) => {
      order.push(String(decodeDocument(document).persona.contacts.length));
      return Promise.resolve();
    });
    const stores = createSessionStores(doc, seal, jest.fn());
    stores.persona.set((data) => ({ ...data, contacts: [{ name: 'a', address: '0x01' }] }));
    await stores.flush();
    stores.persona.set((data) => ({
      ...data,
      contacts: [...data.contacts, { name: 'b', address: '0x02' }],
    }));
    await stores.flush();
    expect(order).toEqual(['1', '2']);
  });

  it('writes nothing after dispose', async () => {
    const seal = jest.fn(() => Promise.resolve());
    const stores = createSessionStores(doc, seal, jest.fn());
    stores.persona.set((data) => ({ ...data, historyNoteSeen: true }));
    stores.dispose();
    await jest.advanceTimersByTimeAsync(1000);
    expect(seal).not.toHaveBeenCalled();
  });

  it('reports a failed write and retries it on the next flush', async () => {
    const onError = jest.fn();
    const seal = jest
      .fn<Promise<void>, [string]>()
      .mockRejectedValueOnce(new Error('locked'))
      .mockResolvedValue(undefined);
    const stores = createSessionStores(doc, seal, onError);
    stores.persona.set((data) => ({ ...data, historyNoteSeen: true }));
    await jest.advanceTimersByTimeAsync(1000);
    expect(onError).toHaveBeenCalledTimes(1);
    await stores.flush();
    expect(seal).toHaveBeenCalledTimes(2);
  });
});
