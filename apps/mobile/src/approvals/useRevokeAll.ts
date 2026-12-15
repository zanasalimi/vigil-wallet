import { useCallback, useEffect, useRef, useState } from 'react';

import type { ApprovalsController } from './controller';
import { runRevokeAll, type RevokeAllOutcome } from './revokeAll';
import type { ApprovalRow } from './rows';

export type RevokeAllPhase = 'idle' | 'running' | RevokeAllOutcome;

export interface RevokeAllState {
  phase: RevokeAllPhase;
  /** The approval being revoked now, counting from 1. */
  place: number;
  total: number;
  revoked: number;
  /** Times the person chose to keep waiting on this approval; restarts its wait. */
  keeps: number;
}

const idle: RevokeAllState = { phase: 'idle', place: 0, total: 0, revoked: 0, keeps: 0 };

/** Runs "Revoke all" through the same controller as a single revoke, one approval at a time. */
export function useRevokeAll(controller: ApprovalsController): {
  state: RevokeAllState;
  start: (rows: readonly ApprovalRow[]) => void;
  stop: () => void;
  keepWaiting: () => void;
  reset: () => void;
} {
  const [state, setState] = useState<RevokeAllState>(idle);
  const stopRequested = useRef(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const start = useCallback(
    (rows: readonly ApprovalRow[]) => {
      stopRequested.current = false;
      setState({ ...idle, phase: 'running', total: rows.length });
      void runRevokeAll(rows, {
        stopped: () => stopRequested.current,
        started: (place, total) => {
          if (live.current) setState((value) => ({ ...value, place, total, keeps: 0 }));
        },
        revoke: async (row) => {
          await controller.revoke(row);
          // The controller reports a finished revoke as a notice; anything else, including a
          // refusal at the signing sheet, means this approval is still open.
          return controller.state.get().notice?.kind === 'revoked';
        },
      }).then((result) => {
        if (live.current) {
          setState((value) => ({ ...value, phase: result.outcome, revoked: result.revoked }));
        }
      });
    },
    [controller],
  );

  const stop = useCallback(() => {
    stopRequested.current = true;
    // The run finishes the approval in flight; the screen stops waiting for it now.
    setState((value) => (value.phase === 'running' ? { ...value, phase: 'stopped' } : value));
  }, []);

  const keepWaiting = useCallback(() => {
    setState((value) => ({ ...value, keeps: value.keeps + 1 }));
  }, []);

  const reset = useCallback(() => {
    setState(idle);
  }, []);

  return { state, start, stop, keepWaiting, reset };
}
