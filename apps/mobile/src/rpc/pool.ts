const failuresBeforeDown = 3;
const firstPauseMs = 60_000;
const longestPauseMs = 15 * 60_000;

interface Health {
  failures: number;
  /** How many times the endpoint has gone down since its last success. */
  strikes: number;
  downUntil: number;
}

export interface PoolOptions {
  now: () => number;
  /** Endpoints added by the user; used first for display reads. */
  userUrls?: readonly string[];
}

/**
 * The endpoints of one network and what is known about their health. Three failures in a
 * row take an endpoint out for a minute; each repeat doubles that, up to 15 minutes.
 */
export class EndpointPool {
  private readonly builtIn: readonly string[];
  private user: readonly string[];
  private readonly health = new Map<string, Health>();
  private readonly disabled = new Set<string>();
  private readonly now: () => number;
  private turn = 0;

  constructor(builtIn: readonly string[], options: PoolOptions) {
    this.builtIn = builtIn;
    this.user = options.userUrls ?? [];
    this.now = options.now;
  }

  /** Replaces the person's own endpoints, as when they edit the address in Settings. */
  setUser(urls: readonly string[]): void {
    this.user = urls;
  }

  private stateOf(url: string): Health {
    let state = this.health.get(url);
    if (state === undefined) {
      state = { failures: 0, strikes: 0, downUntil: 0 };
      this.health.set(url, state);
    }
    return state;
  }

  isDown(url: string): boolean {
    return this.disabled.has(url) || this.stateOf(url).downUntil > this.now();
  }

  allDown(): boolean {
    return [...this.user, ...this.builtIn].every((url) => this.isDown(url));
  }

  recordSuccess(url: string): void {
    const state = this.stateOf(url);
    state.failures = 0;
    state.strikes = 0;
    state.downUntil = 0;
  }

  recordFailure(url: string): void {
    const state = this.stateOf(url);
    state.failures += 1;
    if (state.failures < failuresBeforeDown) return;
    const pause = Math.min(firstPauseMs * 2 ** state.strikes, longestPauseMs);
    state.downUntil = this.now() + pause;
    state.strikes += 1;
    state.failures = 0;
  }

  /**
   * Rests an endpoint at once, for one that still refuses for its limits after every retry. Calls
   * that were already out report the same limit, so a resting endpoint is not rested for longer.
   */
  rest(url: string): void {
    const state = this.stateOf(url);
    if (state.downUntil > this.now()) return;
    state.failures = failuresBeforeDown - 1;
    this.recordFailure(url);
  }

  /** How often the endpoint has been rested since its last success. */
  restsOf(url: string): number {
    return this.stateOf(url).strikes;
  }

  /** Takes an endpoint out for good, such as a user RPC that reports another chain. */
  disable(url: string): void {
    this.disabled.add(url);
  }

  /** Forgets every rest and failure count, for when the network itself was the problem. */
  resetBackoff(): void {
    this.health.clear();
  }

  private rotate(urls: readonly string[]): string[] {
    const live = urls.filter((url) => !this.isDown(url));
    if (live.length === 0) return [];
    const start = this.turn % live.length;
    return [...live.slice(start), ...live.slice(0, start)];
  }

  /** Rested endpoints, the one that comes back soonest first. Endpoints taken out for good are left out. */
  private rested(urls: readonly string[]): string[] {
    return urls
      .filter((url) => !this.disabled.has(url) && this.isDown(url))
      .sort((a, b) => this.stateOf(a).downUntil - this.stateOf(b).downUntil);
  }

  /**
   * Up to `count` live endpoints for a display read: the user's own first, then built-ins.
   * When every endpoint is resting, the one that returns soonest is tried anyway, so a screen
   * does not stay empty for the length of the pause after the network came back.
   */
  pick(count: number): string[] {
    const picked = [...this.rotate(this.user), ...this.rotate(this.builtIn)].slice(0, count);
    this.turn += 1;
    if (picked.length > 0) return picked;
    const [soonest] = this.rested([...this.user, ...this.builtIn]);
    return soonest === undefined || count < 1 ? [] : [soonest];
  }

  /**
   * Two endpoints, at least one built-in, for reads that decide a signature. A resting endpoint
   * fills a place a live one cannot: refusing to ask would not be safer, since a source that
   * still fails leaves the two-source check without an answer and signing is refused anyway,
   * while a source that has recovered lets the request through at once.
   */
  pickForSigning(): string[] {
    const liveBuiltIn = this.rotate(this.builtIn);
    const liveUser = this.rotate(this.user);
    this.turn += 1;
    const first = liveBuiltIn[0] ?? this.rested(this.builtIn)[0];
    if (first === undefined) return [];
    const ordered = [
      ...liveBuiltIn,
      ...liveUser,
      ...this.rested(this.builtIn),
      ...this.rested(this.user),
    ];
    const second = ordered.find((url) => url !== first);
    return second === undefined ? [first] : [first, second];
  }
}
