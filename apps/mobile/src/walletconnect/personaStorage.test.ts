import {
  PersonaStorage,
  StorageBudgetError,
  maxStoreBytes,
  type PersonaSection,
  type Scheduler,
} from './personaStorage';

class FakeScheduler implements Scheduler {
  time = 1_000_000;
  private timers: { at: number; run: () => void; id: number }[] = [];
  private nextId = 1;

  nowMs(): number {
    return this.time;
  }

  after(ms: number, run: () => void): () => void {
    const id = this.nextId++;
    this.timers.push({ at: this.time + ms, run, id });
    return () => {
      this.timers = this.timers.filter((timer) => timer.id !== id);
    };
  }

  /** Moves the clock and runs what came due. */
  async advance(ms: number): Promise<void> {
    this.time += ms;
    const due = this.timers.filter((timer) => timer.at <= this.time);
    this.timers = this.timers.filter((timer) => timer.at > this.time);
    due.forEach((timer) => {
      timer.run();
    });
    await Promise.resolve();
    await Promise.resolve();
  }

  get pending(): number {
    return this.timers.length;
  }
}

class FakeSection implements PersonaSection {
  writes: Record<string, string>[] = [];
  failNext = false;

  constructor(private stored: Record<string, string> = {}) {}

  read(): Readonly<Record<string, string>> {
    return this.stored;
  }

  write(entries: Record<string, string>): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('native_failure'));
    }
    this.writes.push({ ...entries });
    this.stored = { ...entries };
    return Promise.resolve();
  }
}

function create(initial: Record<string, string> = {}, nowSeconds = 1_000) {
  const scheduler = new FakeScheduler();
  const section = new FakeSection(initial);
  const storage = new PersonaStorage(section, scheduler, () => nowSeconds);
  return { scheduler, section, storage };
}

describe('PersonaStorage reads', () => {
  it('serves what the opened persona document already holds', async () => {
    const { storage } = create({ a: JSON.stringify({ n: 1 }), b: JSON.stringify('x') });
    expect(await storage.getKeys()).toEqual(['a', 'b']);
    expect(await storage.getItem('a')).toEqual({ n: 1 });
    expect(await storage.getItem('missing')).toBeUndefined();
    expect(await storage.getEntries()).toEqual([
      ['a', { n: 1 }],
      ['b', 'x'],
    ]);
  });

  it('survives a value written by an older build that is not valid JSON', async () => {
    const { storage } = create({ broken: '{not json' });
    expect(await storage.getItem('broken')).toBeUndefined();
  });
});

describe('PersonaStorage writes', () => {
  it('shows a write at once but hands it to native code only after two seconds', async () => {
    const { storage, section, scheduler } = create();
    await storage.setItem('k', { v: 1 });
    expect(await storage.getItem('k')).toEqual({ v: 1 });
    expect(section.writes).toHaveLength(0);
    await scheduler.advance(1_999);
    expect(section.writes).toHaveLength(0);
    await scheduler.advance(1);
    expect(section.writes).toEqual([{ k: JSON.stringify({ v: 1 }) }]);
  });

  it('coalesces a burst into one write', async () => {
    const { storage, section, scheduler } = create();
    await storage.setItem('a', 1);
    await storage.setItem('b', 2);
    await storage.removeItem('a');
    await scheduler.advance(2_000);
    expect(section.writes).toEqual([{ b: '2' }]);
  });

  it('starts a new two-second window after each write', async () => {
    const { storage, section, scheduler } = create();
    await storage.setItem('a', 1);
    await scheduler.advance(2_000);
    await storage.setItem('a', 2);
    await scheduler.advance(1_999);
    expect(section.writes).toHaveLength(1);
    await scheduler.advance(1);
    expect(section.writes).toHaveLength(2);
  });

  it('flushes immediately on request and cancels the timer', async () => {
    const { storage, section, scheduler } = create();
    await storage.setItem('a', 1);
    await storage.flush();
    expect(section.writes).toEqual([{ a: '1' }]);
    expect(scheduler.pending).toBe(0);
  });

  it('does not write when nothing changed', async () => {
    const { storage, section } = create({ a: '1' });
    await storage.flush();
    expect(section.writes).toHaveLength(0);
  });

  it('keeps the change pending when native code fails, and reports it on flush', async () => {
    const { storage, section } = create();
    await storage.setItem('a', 1);
    section.failNext = true;
    await expect(storage.flush()).rejects.toThrow('native_failure');
    await storage.flush();
    expect(section.writes).toEqual([{ a: '1' }]);
  });

  it('stops writing after dispose', async () => {
    const { storage, section, scheduler } = create();
    await storage.setItem('a', 1);
    storage.dispose();
    await scheduler.advance(5_000);
    expect(section.writes).toHaveLength(0);
  });

  // The client keeps writing for a moment after the lock; a rejection there would surface as an
  // unhandled one, and a write that stuck would carry this persona's data into the next unlock.
  it('ignores writes and removals after dispose, without a rejection or a trace', async () => {
    const { storage, section, scheduler } = create({ keep: '"1"' });
    storage.dispose();
    await expect(storage.setItem('late', 1)).resolves.toBeUndefined();
    await expect(storage.removeItem('keep')).resolves.toBeUndefined();
    await scheduler.advance(5_000);
    await storage.flush();
    expect(section.writes).toHaveLength(0);
    expect(await storage.getKeys()).toEqual([]);
    expect(await storage.getEntries()).toEqual([]);
    expect(await storage.getItem('late')).toBeUndefined();
    expect(await storage.getItem('keep')).toBeUndefined();
  });

  it('does not write an empty document when flushed after a failed write and a dispose', async () => {
    const { storage, section } = create({ keep: '"1"' });
    await storage.setItem('a', 1);
    section.failNext = true;
    await expect(storage.flush()).rejects.toThrow('native_failure');
    storage.dispose();
    await expect(storage.flush()).resolves.toBeUndefined();
    expect(section.writes).toHaveLength(0);
  });

  it('does not schedule a retry for a write that failed after the dispose', async () => {
    const { storage, section, scheduler } = create();
    let fail: (error: Error) => void = () => undefined;
    section.write = () =>
      new Promise<void>((_resolve, reject) => {
        fail = reject;
      });
    await storage.setItem('a', 1);
    await scheduler.advance(2_000);
    storage.dispose();
    fail(new Error('native_failure'));
    await scheduler.advance(0);
    expect(scheduler.pending).toBe(0);
  });

  it('round-trips values that JSON cannot hold, such as bigint', async () => {
    const { storage } = create();
    await storage.setItem('big', { amount: 10n ** 20n });
    expect(await storage.getItem('big')).toEqual({ amount: 10n ** 20n });
  });
});

describe('PersonaStorage budget', () => {
  const filler = (bytes: number) => 'x'.repeat(bytes);

  it('drops message history first when a write would not fit', async () => {
    const { storage } = create({
      'wc@2:core:0.3//messages': JSON.stringify(filler(maxStoreBytes - 1_000)),
      'wc@2:client:0.3//session': JSON.stringify([{ topic: 't', expiry: 5_000 }]),
    });
    await storage.setItem('wc@2:core:0.3//keychain', filler(5_000));
    expect(await storage.getItem('wc@2:core:0.3//messages')).toBeUndefined();
    expect(await storage.getItem('wc@2:client:0.3//session')).toEqual([
      { topic: 't', expiry: 5_000 },
    ]);
  });

  it('then drops expired sessions, keeping live ones', async () => {
    const { storage } = create(
      {
        'wc@2:client:0.3//session': JSON.stringify([
          { topic: 'old', expiry: 500, pad: filler(maxStoreBytes / 2) },
          { topic: 'live', expiry: 5_000 },
        ]),
        other: JSON.stringify(filler(maxStoreBytes / 2 - 2_000)),
      },
      1_000,
    );
    await storage.setItem('wc@2:core:0.3//keychain', filler(10_000));
    const sessions = await storage.getItem<{ topic: string }[]>('wc@2:client:0.3//session');
    expect(sessions?.map((session) => session.topic)).toEqual(['live']);
  });

  it('fails the write without evicting anything else', async () => {
    const { storage, section } = create({
      'wc@2:core:0.3//keychain': JSON.stringify(filler(maxStoreBytes - 100)),
    });
    await expect(storage.setItem('extra', filler(1_000))).rejects.toBeInstanceOf(
      StorageBudgetError,
    );
    expect(await storage.getItem('extra')).toBeUndefined();
    expect(await storage.getKeys()).toEqual(['wc@2:core:0.3//keychain']);
    await storage.flush();
    expect(section.writes).toHaveLength(0);
  });

  it('counts bytes, not characters', async () => {
    const { storage } = create();
    await expect(storage.setItem('k', 'é'.repeat(maxStoreBytes / 2))).rejects.toBeInstanceOf(
      StorageBudgetError,
    );
  });
});

describe('PersonaStorage isolation', () => {
  it('keeps two personas completely separate', async () => {
    const first = create();
    const second = create();
    await first.storage.setItem('wc@2:core:0.3//client_id', 'relay-id-a');
    await second.storage.setItem('wc@2:core:0.3//client_id', 'relay-id-b');
    await first.storage.flush();
    await second.storage.flush();
    expect(first.section.writes).toEqual([{ 'wc@2:core:0.3//client_id': '"relay-id-a"' }]);
    expect(second.section.writes).toEqual([{ 'wc@2:core:0.3//client_id': '"relay-id-b"' }]);
    expect(await second.storage.getItem('wc@2:core:0.3//client_id')).toBe('relay-id-b');
  });
});
