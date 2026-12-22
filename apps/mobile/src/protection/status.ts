// The one protection status every surface reads, and the pure function that works it out.
import type { VaultWatchState } from '../alerts/types';
import { supportedChains } from '../chains/chains';

export type ProtectionLevel = 'checking' | 'protected' | 'limited' | 'offline';

export type ProtectionReason =
  | 'no_network'
  | 'backend_unreachable'
  | 'backend_unverified'
  | 'watcher_behind'
  | 'simulation_unavailable'
  | 'chain_unreachable'
  | 'alerts_off'
  | 'push_unregistered'
  | 'device_modified'
  | 'integrity_unchecked'
  | 'vault_watch_failed';

export type ProtectionNotice = 'ios_wakes_best_effort';

export interface ProtectionReasonEntry {
  reason: ProtectionReason;
  /** Set for the per-network reasons; null for the rest. */
  chainId: number | null;
}

export interface ProtectionStatus {
  level: ProtectionLevel;
  /** Most severe first; empty when protected or checking. */
  reasons: readonly ProtectionReasonEntry[];
  notices: readonly ProtectionNotice[];
  /** When the inputs were last complete, on the monotonic clock; null while checking. */
  checkedAtMs: number | null;
}

export const checkingStatus: ProtectionStatus = {
  level: 'checking',
  reasons: [],
  notices: [],
  checkedAtMs: null,
};

export const FEED_FRESH_MS = 15 * 60_000;
export const FEED_REFRESH_MS = 5 * 60_000;
export const WATCHER_MAX_LAG_SECS = 300;
export const CHAIN_READ_FRESH_MS = 5 * 60_000;
export const VAULT_WATCH_MAX_AGE_MS = 30 * 86_400_000;

export interface ProtectionInputs {
  /** Monotonic clock; every age below uses it, so a changed wall clock cannot move a status. */
  monotonicMs: number;
  online: boolean;
  integrity: {
    device: 'clean' | 'compromised' | 'unknown';
    app: 'verified' | 'unverified_build' | 'tampered' | 'not_checked' | 'unknown';
  };
  feed: {
    /** When a feed last verified, on the monotonic clock; null if none has in this process. */
    verifiedAtMs: number | null;
    lastAttempt: 'verified' | 'unverified' | 'unreachable' | null;
    watcherHead: readonly { chainId: number; blockNumber: bigint }[];
    simulation: readonly { chainId: number; ok: boolean }[];
  };
  /** From the app's own RPC, per active chain; a null block means the last read failed. */
  chainHeads: readonly { chainId: number; blockNumber: bigint | null; readAtMs: number }[];
  activeChainIds: readonly number[];
  push: {
    permission: 'granted' | 'denied' | 'undetermined';
    registered: boolean;
    platform: 'ios' | 'android';
    iosPushAvailable: boolean;
  };
  /** All slots, pads included. `registeredAtMs` is on the same monotonic clock as `monotonicMs`. */
  vaultWatch: readonly VaultWatchState[];
}

const severity: readonly ProtectionReason[] = [
  'device_modified',
  'integrity_unchecked',
  'no_network',
  'backend_unverified',
  'backend_unreachable',
  'chain_unreachable',
  'watcher_behind',
  'simulation_unavailable',
  'vault_watch_failed',
  'push_unregistered',
  'alerts_off',
];

function integrityUnchecked(integrity: ProtectionInputs['integrity']): boolean {
  return integrity.device === 'unknown' || integrity.app !== 'verified';
}

function blockTimeOf(chainId: number): number | null {
  return supportedChains.find((chain) => chain.id === chainId)?.blockTimeSecs ?? null;
}

export function protectionStatus(inputs: ProtectionInputs): ProtectionStatus {
  const { feed, monotonicMs: now } = inputs;
  const reads = inputs.activeChainIds.map((chainId) => ({
    chainId,
    read: inputs.chainHeads.find((head) => head.chainId === chainId),
  }));
  const readable = (read: (typeof reads)[number]['read']): bigint | null =>
    read === undefined || read.blockNumber === null || now - read.readAtMs > CHAIN_READ_FRESH_MS
      ? null
      : read.blockNumber;

  const everyReadFailed =
    reads.length > 0 &&
    reads.every((entry) => entry.read === undefined || entry.read.blockNumber === null);
  if (!inputs.online || (feed.lastAttempt === 'unreachable' && everyReadFailed)) {
    return offline(inputs, reads, readable);
  }
  if (feed.verifiedAtMs === null && feed.lastAttempt === null) return checkingStatus;
  return compute(inputs, reads, readable);
}

type Reads = readonly {
  chainId: number;
  read: ProtectionInputs['chainHeads'][number] | undefined;
}[];
type Readable = (read: Reads[number]['read']) => bigint | null;

function offline(inputs: ProtectionInputs, reads: Reads, readable: Readable): ProtectionStatus {
  const status = compute(inputs, reads, readable);
  return { ...status, level: 'offline' };
}

function compute(inputs: ProtectionInputs, reads: Reads, readable: Readable): ProtectionStatus {
  const { feed, monotonicMs: now } = inputs;
  const found: ProtectionReasonEntry[] = [];
  const add = (reason: ProtectionReason, chainId: number | null = null) => {
    found.push({ reason, chainId });
  };

  if (inputs.integrity.device === 'compromised' || inputs.integrity.app === 'tampered') {
    add('device_modified');
  } else if (!__DEV__ && integrityUnchecked(inputs.integrity)) {
    // A release build that could not check the phone or itself must not read as fully protected.
    // Development builds are never attested, so they are exempt.
    add('integrity_unchecked');
  }
  if (!inputs.online) add('no_network');

  // A feed that failed verification is never read, so it can neither clear a reason nor add one.
  const feedFresh = feed.verifiedAtMs !== null && now - feed.verifiedAtMs <= FEED_FRESH_MS;
  if (feed.lastAttempt === 'unverified') add('backend_unverified');
  else if (!feedFresh) add('backend_unreachable');

  for (const { chainId, read } of reads) {
    const head = readable(read);
    if (head === null) {
      add('chain_unreachable', chainId);
      continue;
    }
    if (!feedFresh) continue;
    const seen = feed.watcherHead.find((item) => item.chainId === chainId);
    const blockTime = blockTimeOf(chainId);
    if (seen === undefined || blockTime === null) {
      add('watcher_behind', chainId);
    } else {
      const behind = head > seen.blockNumber ? head - seen.blockNumber : 0n;
      if (behind * BigInt(blockTime) > BigInt(WATCHER_MAX_LAG_SECS)) add('watcher_behind', chainId);
    }
  }
  if (feedFresh) {
    for (const chainId of inputs.activeChainIds) {
      const probe = feed.simulation.find((item) => item.chainId === chainId);
      if (probe?.ok !== true) add('simulation_unavailable', chainId);
    }
  }

  if (
    inputs.vaultWatch.some(
      (watch) =>
        watch.failed === true ||
        (watch.registeredAtMs !== undefined &&
          now - watch.registeredAtMs >= VAULT_WATCH_MAX_AGE_MS),
    )
  ) {
    add('vault_watch_failed');
  }

  const { push } = inputs;
  const androidUnregistered = push.platform === 'android' && !push.registered;
  if (push.permission === 'denied' || (androidUnregistered && push.permission !== 'granted')) {
    add('alerts_off');
  } else if (androidUnregistered) {
    // Allowed but no token yet: the switches are on, so "off" would be wrong.
    add('push_unregistered');
  }

  found.sort((a, b) => severity.indexOf(a.reason) - severity.indexOf(b.reason));
  const notices: ProtectionNotice[] =
    push.platform === 'ios' && !push.iosPushAvailable ? ['ios_wakes_best_effort'] : [];
  return {
    level: found.length === 0 ? 'protected' : 'limited',
    reasons: found,
    notices,
    checkedAtMs: now,
  };
}
