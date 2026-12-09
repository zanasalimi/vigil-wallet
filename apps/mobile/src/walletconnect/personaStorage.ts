/**
 * The `walletconnect` part of one persona's store document. Native code owns the sealed
 * file; this is the typed seam JavaScript sees after unlock.
 */
export interface PersonaSection {
  /** The map as it was when the document was opened. */
  read(): Readonly<Record<string, string>>;
  /** Hands the whole map to native code to seal. Rejects when it could not be saved. */
  write(entries: Record<string, string>): Promise<void>;
}

export interface Scheduler {
  nowMs(): number;
  /** Runs `run` once after `ms`; the returned function cancels it. */
  after(ms: number, run: () => void): () => void;
}

/** The storage contract the WalletConnect client expects, declared here so no default is imported. */
export interface KeyValueStorage {
  getKeys(): Promise<string[]>;
  getEntries<T = unknown>(): Promise<[string, T][]>;
  getItem<T = unknown>(key: string): Promise<T | undefined>;
  // setItem and parse use T once, but the client's contract is generic, so the signature must match.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  setItem<T = unknown>(key: string, value: T): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export const maxStoreBytes = 256 * 1024;
export const writeIntervalMs = 2_000;

export class StorageBudgetError extends Error {
  constructor() {
    super('walletconnect_storage_full');
    this.name = 'StorageBudgetError';
  }
}

// The client's own key names. Message history is rebuilt from the relay, so it is the first
// thing to give up; sessions are only dropped once they have expired anyway.
const messageHistoryKeys = /\/\/(messages|history)$/;

// JSON has no bigint, and the client stores a few. A tagged object keeps them apart from
// ordinary strings that happen to look like numbers.
const bigintTag = '__bigint';

function encode(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'bigint' ? { [bigintTag]: item.toString() } : item,
  );
}

function decode(raw: string): unknown {
  return JSON.parse(raw, (_key, item: unknown) => {
    if (typeof item === 'object' && item !== null && bigintTag in item) {
      const digits = (item as Record<string, unknown>)[bigintTag];
      if (typeof digits === 'string' && /^-?\d+$/.test(digits)) return BigInt(digits);
    }
    return item;
  }) as unknown;
}

function byteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

function sizeOf(entries: Readonly<Record<string, string>>): number {
  return Object.entries(entries).reduce(
    (total, [key, value]) => total + byteLength(key) + byteLength(value),
    0,
  );
}

/**
 * WalletConnect storage for one persona. Reads and writes go to an in-memory copy of the
 * persona's `walletconnect` map; changes reach native code in batches, and on `flush`.
 */
export class PersonaStorage implements KeyValueStorage {
  private entries: Record<string, string>;
  private dirty = false;
  private cancelTimer: (() => void) | null = null;
  private inFlight: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(
    private readonly section: PersonaSection,
    private readonly scheduler: Scheduler,
    private readonly nowSeconds: () => number,
  ) {
    this.entries = { ...section.read() };
  }

  getKeys(): Promise<string[]> {
    return Promise.resolve(Object.keys(this.entries));
  }

  getEntries<T = unknown>(): Promise<[string, T][]> {
    const result: [string, T][] = [];
    for (const [key, raw] of Object.entries(this.entries)) {
      const value = this.parse<T>(raw);
      if (value !== undefined) result.push([key, value]);
    }
    return Promise.resolve(result);
  }

  getItem<T = unknown>(key: string): Promise<T | undefined> {
    const raw = this.entries[key];
    return Promise.resolve(raw === undefined ? undefined : this.parse<T>(raw));
  }

  // The client declares these methods generic, so the signatures must match.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  setItem<T = unknown>(key: string, value: T): Promise<void> {
    // The client's timers can still fire after a lock. Their writes are dropped, not rejected, so
    // nothing surfaces as an unhandled rejection and nothing reaches the next persona's store.
    if (this.disposed) return Promise.resolve();
    const next = { ...this.entries, [key]: encode(value) };
    const fitted = this.fit(next);
    if (fitted === null) return Promise.reject(new StorageBudgetError());
    this.entries = fitted;
    this.markDirty();
    return Promise.resolve();
  }

  removeItem(key: string): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (key in this.entries) {
      this.entries = Object.fromEntries(
        Object.entries(this.entries).filter(([existing]) => existing !== key),
      );
      this.markDirty();
    }
    return Promise.resolve();
  }

  /** Writes any pending change now. Called on lock and when the app goes to the background. */
  async flush(): Promise<void> {
    this.cancelPending();
    await this.persist();
  }

  /** Stops all future writes and empties the reads. The caller flushes first to keep pending changes. */
  dispose(): void {
    this.disposed = true;
    this.cancelPending();
    this.entries = {};
  }

  // The caller chooses the result type; the stored value is checked where it is used.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  private parse<T>(raw: string): T | undefined {
    try {
      return decode(raw) as T;
    } catch {
      return undefined;
    }
  }

  private markDirty(): void {
    // A write that failed across the lock must not schedule another for a persona that is gone.
    if (this.disposed) return;
    this.dirty = true;
    if (this.cancelTimer !== null) return;
    this.cancelTimer = this.scheduler.after(writeIntervalMs, () => {
      this.cancelTimer = null;
      void this.persist().catch(() => {
        // The change stays pending; the next write or the flush on lock retries it.
        this.markDirty();
      });
    });
  }

  private cancelPending(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  private persist(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.inFlight = this.inFlight
      .catch(() => undefined)
      .then(async () => {
        if (!this.dirty || this.disposed) return;
        const snapshot = { ...this.entries };
        this.dirty = false;
        try {
          await this.section.write(snapshot);
        } catch (error) {
          this.dirty = true;
          throw error;
        }
      });
    return this.inFlight;
  }

  /** The entries, pruned to fit the budget, or null when pruning is not enough. */
  private fit(entries: Record<string, string>): Record<string, string> | null {
    if (sizeOf(entries) <= maxStoreBytes) return entries;
    const pruned = Object.fromEntries(
      Object.entries(entries).filter(([key]) => !messageHistoryKeys.test(key)),
    );
    if (sizeOf(pruned) <= maxStoreBytes) return pruned;
    for (const [key, raw] of Object.entries(pruned)) {
      if (!key.endsWith('//session')) continue;
      const sessions = this.parse<unknown>(raw);
      if (!Array.isArray(sessions)) continue;
      const live = sessions.filter(
        (session: unknown) =>
          typeof session === 'object' &&
          session !== null &&
          'expiry' in session &&
          typeof session.expiry === 'number' &&
          session.expiry > this.nowSeconds(),
      );
      pruned[key] = encode(live);
    }
    return sizeOf(pruned) <= maxStoreBytes ? pruned : null;
  }
}
