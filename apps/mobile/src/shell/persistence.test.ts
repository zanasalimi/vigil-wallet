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

  it('never runs two seals at once and writes the latest state once after a slow one', async () => {
    const finishers: (() => void)[] = [];
    let active = 0;
    let peak = 0;
    const seal = jest.fn<Promise<void>, [string]>(
      () =>
        new Promise<void>((resolve) => {
          active += 1;
          peak = Math.max(peak, active);
          finishers.push(() => {
            active -= 1;
            resolve();
          });
        }),
    );
    const stores = createSessionStores(doc, seal, jest.fn());
    stores.persona.set((data) => ({ ...data, historyNoteSeen: true }));
    await jest.advanceTimersByTimeAsync(300);
    expect(seal).toHaveBeenCalledTimes(1);
    for (let n = 0; n < 5; n += 1) {
      stores.settings.set((value) => ({ ...value, autoLock: n % 2 === 0 ? '5m' : '1m' }));
      await jest.advanceTimersByTimeAsync(300);
    }
    expect(seal).toHaveBeenCalledTimes(1);
    finishers[0]?.();
    await jest.advanceTimersByTimeAsync(0);
    expect(seal).toHaveBeenCalledTimes(2);
    expect(decodeDocument(seal.mock.calls[1]?.[0] ?? '').settings.autoLock).toBe('5m');
    finishers[1]?.();
    await jest.advanceTimersByTimeAsync(1000);
    expect(seal).toHaveBeenCalledTimes(2);
    expect(peak).toBe(1);
  });

  it('flush during a seal resolves only after the follow-up write', async () => {
    const finishers: (() => void)[] = [];
    const seal = jest.fn<Promise<void>, [string]>(
      () =>
        new Promise<void>((resolve) => {
          finishers.push(resolve);
        }),
    );
    const stores = createSessionStores(doc, seal, jest.fn());
    stores.persona.set((data) => ({ ...data, historyNoteSeen: true }));
    void stores.flush();
    stores.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
    let done = false;
    void stores.flush().then(() => {
      done = true;
    });
    finishers[0]?.();
    await jest.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    expect(seal).toHaveBeenCalledTimes(2);
    finishers[1]?.();
    await jest.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it('reports a failed seal and writes the change again on the next flush', async () => {
    const onError = jest.fn();
    const seal = jest
      .fn<Promise<void>, [string]>()
      .mockRejectedValueOnce(new Error('native'))
      .mockResolvedValue(undefined);
    const stores = createSessionStores(doc, seal, onError);
    stores.persona.set((data) => ({ ...data, historyNoteSeen: true }));
    await stores.flush();
    expect(onError).toHaveBeenCalledTimes(1);
    await stores.flush();
    expect(seal).toHaveBeenCalledTimes(2);
  });
});
