import type { VaultWatchState } from '../alerts/types';
import type { NotificationPermission, PushPlatform } from '../push/port';
import type { Store } from '../store/store';
import type { FeedObservation } from './feedRecord';
import { protectionStatus, type ProtectionInputs, type ProtectionStatus } from './status';

/** How often the chains' heads, the notification permission and the clock-based reasons are re-read. */
export const HEAD_READ_MS = 60_000;
const RECOMPUTE_MS = 15_000;

export interface MonitorDeps {
  monotonicMs: () => number;
  wallMs: () => number;
  /** The system's connection state; the listener may fire at once. Returns the unsubscribe. */
  connectivity: (listener: (online: boolean) => void) => () => void;
  feed: Store<FeedObservation>;
  activeChainIds: () => readonly number[];
  /** The chain's latest block from the app's own endpoints, or null when none answered. */
  readHead: (chainId: number) => Promise<bigint | null>;
  /** Null in a build without a notification service. */
  permission: (() => Promise<NotificationPermission>) | null;
  pushSchedule: Store<{ nextAtMs: number | null }>;
  platform: PushPlatform;
  iosPushAvailable: boolean;
  integrity: () => Promise<Pick<ProtectionInputs['integrity'], 'device' | 'app'>>;
  watches: () => readonly VaultWatchState[];
  /** Fires when the open persona's store changes, which is how a failed registration is noticed. */
  onWatchesChange: (listener: () => void) => () => void;
  publish: (status: ProtectionStatus) => void;
}

function permissionInput(
  value: NotificationPermission | null,
): ProtectionInputs['push']['permission'] {
  if (value === 'granted') return 'granted';
  if (value === 'ask') return 'undetermined';
  // No service, or denied for good: either way nothing can wake the phone.
  return 'denied';
}

/**
 * Gathers the inputs of the protection status and publishes it as they change and as time
 * passes. Both personas run exactly this, so the status costs the same reads in either.
 * Until the first read of every input has finished the status stays "checking".
 */
export function startProtectionMonitor(deps: MonitorDeps): () => void {
  let online = true;
  let heads: ProtectionInputs['chainHeads'] = [];
  let permission: ProtectionInputs['push']['permission'] | null = null;
  let integrity: ProtectionInputs['integrity'] | null = null;
  let headsRead = false;
  let stopped = false;
  let reading = false;

  function recompute(): void {
    if (stopped) return;
    const ready = headsRead && permission !== null && integrity !== null;
    // Offline is true without any read, and saying "checking" there would hide it.
    if (!ready && online) return;
    const monotonicMs = deps.monotonicMs();
    const activeChainIds = deps.activeChainIds();
    // A network the person switched on after the last round is read now, not a minute from now.
    if (ready && activeChainIds.some((id) => !heads.some((head) => head.chainId === id))) {
      void readAll();
    }
    // Registrations carry wall-clock times; moving them onto the monotonic clock keeps the status
    // function on one clock.
    const toMonotonic = monotonicMs - deps.wallMs();
    deps.publish(
      protectionStatus({
        monotonicMs,
        online,
        integrity: integrity ?? { device: 'unknown', app: 'unknown' },
        feed: deps.feed.get(),
        chainHeads: heads,
        activeChainIds,
        push: {
          permission: permission ?? 'denied',
          registered: deps.pushSchedule.get().nextAtMs !== null,
          platform: deps.platform,
          iosPushAvailable: deps.iosPushAvailable,
        },
        vaultWatch: deps
          .watches()
          .map((watch) =>
            watch.registeredAtMs === undefined
              ? watch
              : { ...watch, registeredAtMs: watch.registeredAtMs + toMonotonic },
          ),
      }),
    );
  }

  async function readAll(): Promise<void> {
    if (reading) return;
    reading = true;
    try {
      const ids = deps.activeChainIds();
      const [read, granted] = await Promise.all([
        Promise.all(
          ids.map(async (chainId) => {
            const blockNumber = await deps.readHead(chainId).catch(() => null);
            return { chainId, blockNumber, readAtMs: deps.monotonicMs() };
          }),
        ),
        deps.permission === null ? Promise.resolve(null) : deps.permission().catch(() => null),
      ]);
      heads = read;
      permission = permissionInput(granted);
      headsRead = true;
      if (integrity === null || integrity.device === 'unknown') {
        integrity = await deps.integrity().catch(() => ({
          device: 'unknown' as const,
          app: 'unknown' as const,
        }));
      }
    } finally {
      reading = false;
    }
    recompute();
  }

  const stopConnectivity = deps.connectivity((next) => {
    const came = next && !online;
    online = next;
    recompute();
    if (came) void readAll();
  });
  const stopFeed = deps.feed.subscribe(recompute);
  const stopSchedule = deps.pushSchedule.subscribe(recompute);
  const stopWatches = deps.onWatchesChange(recompute);
  const readTimer = setInterval(() => {
    void readAll();
  }, HEAD_READ_MS);
  const recomputeTimer = setInterval(recompute, RECOMPUTE_MS);
  void readAll();

  return () => {
    stopped = true;
    stopConnectivity();
    stopFeed();
    stopSchedule();
    stopWatches();
    clearInterval(readTimer);
    clearInterval(recomputeTimer);
  };
}
