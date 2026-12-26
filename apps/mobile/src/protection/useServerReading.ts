import { useBackendStatus, type BackendReading } from '../api/useBackendStatus';
import { useProtectionStatus } from './source';

export type ServerReading = BackendReading | 'limited';

/**
 * The one reading of the server every screen shows. An answering server only reads as working while
 * the core finds its simulation and signed answers usable, so Settings and Networks cannot disagree.
 */
export function useServerReading(): ServerReading {
  const reading = useBackendStatus();
  const status = useProtectionStatus();
  const impaired = status.reasons.some(
    (entry) =>
      entry.reason === 'simulation_unavailable' ||
      entry.reason === 'watcher_behind' ||
      entry.reason === 'backend_unverified' ||
      entry.reason === 'backend_unreachable',
  );
  return reading === 'reachable' && impaired ? 'limited' : reading;
}
