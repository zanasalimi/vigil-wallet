import type { Store } from '../store/store';
import type { Send } from './signedRequest';

export interface BackendStatus {
  /** False while the limited-protection banner should show. */
  available: boolean;
}

const simulationTimeoutWindowMs = 5 * 60_000;
const recentAnswerMs = 30_000;

/**
 * Reads the server answers for one network at a time. A 503 from them means that network's
 * upstream is down, which their own screens already report per network; it says nothing about
 * the checks that run before signing.
 */
const perNetworkPaths: ReadonlySet<string> = new Set(['/v1/approvals', '/v1/vaults/queue']);

export interface BackendMonitor {
  /** Watches every result of `send` and updates the status from it. */
  wrap(send: Send): Send;
  /**
   * A failed health check marks the backend unavailable. A good one changes nothing: only a
   * verified signed response restores trust, because /health is not signed.
   */
  healthChecked(result: 'ok' | 'fail'): void;
  /**
   * True for thirty seconds after a verified signed response. That is stronger evidence the
   * server answers than /health, which can wait behind a long queue of requests.
   */
  answeredRecently(): boolean;
}

/**
 * Tracks whether the backend can be relied on. It is unavailable after a response that fails
 * verification, a server error, a failed health check, or two simulation timeouts within five
 * minutes, and available again after one verified response. A device that is offline says
 * nothing about the backend, so offline results leave the status alone.
 */
export function createBackendMonitor(deps: {
  status: Store<BackendStatus>;
  nowMs: () => number;
}): BackendMonitor {
  let simulationTimeouts: number[] = [];
  let lastVerifiedMs: number | null = null;

  const set = (available: boolean) => {
    deps.status.set((current) => (current.available === available ? current : { available }));
  };

  return {
    wrap: (send) => async (request) => {
      const result = await send(request);
      if (result.ok) {
        simulationTimeouts = [];
        lastVerifiedMs = deps.nowMs();
        set(true);
      } else if (
        result.reason === 'unverified' ||
        (result.reason === 'unavailable' && !perNetworkPaths.has(request.path))
      ) {
        set(false);
      } else if (result.reason === 'timeout' && request.path === '/v1/simulate') {
        const now = deps.nowMs();
        simulationTimeouts = [...simulationTimeouts, now].filter(
          (at) => now - at <= simulationTimeoutWindowMs,
        );
        if (simulationTimeouts.length >= 2) set(false);
      }
      return result;
    },
    healthChecked(result) {
      if (result === 'fail') set(false);
    },
    answeredRecently: () =>
      lastVerifiedMs !== null && deps.nowMs() - lastVerifiedMs <= recentAnswerMs,
  };
}
