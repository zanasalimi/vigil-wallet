// The shape of the one protection status every surface reads. Levels, reasons and thresholds are
// owned by the core's status function; this file only types what it returns.

export type ProtectionLevel = 'checking' | 'protected' | 'limited' | 'offline';

export type ProtectionReason =
  | 'no_network'
  | 'backend_unreachable'
  | 'backend_unverified'
  | 'watcher_behind'
  | 'simulation_unavailable'
  | 'chain_unreachable'
  | 'alerts_off'
  | 'device_modified'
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
