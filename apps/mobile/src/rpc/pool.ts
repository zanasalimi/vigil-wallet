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
  private readonly user: readonly string[];
  private readonly health = new Map<string, Health>();
  private readonly disabled = new Set<string>();
  private readonly now: () => number;
  private turn = 0;

  constructor(builtIn: readonly string[], options: PoolOptions) {
    this.builtIn = builtIn;
    this.user = options.userUrls ?? [];
    this.now = options.now;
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

  /** Up to `count` live endpoints for a display read: the user's own first, then built-ins. */
  pick(count: number): string[] {
    const picked = [...this.rotate(this.user), ...this.rotate(this.builtIn)].slice(0, count);
    this.turn += 1;
    return picked;
  }

  /** Two live endpoints, at least one built-in, for reads that decide a signature. */
  pickForSigning(): string[] {
    const builtIn = this.rotate(this.builtIn);
    const user = this.rotate(this.user);
    this.turn += 1;
    const first = builtIn[0];
    if (first === undefined) return [];
    const second = builtIn[1] ?? user[0];
    return second === undefined ? [first] : [first, second];
  }
}
